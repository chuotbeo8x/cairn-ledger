import React, { useState } from 'react';
import {
  Check,
  CloudUpload,
  Database,
  Download,
  HardDrive,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Smartphone,
  Trash2,
  UploadCloud,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Lang, OfflineQueuedTx, Workspace } from '../../types/ledger.ts';
import type { SystemFeedbackCategory } from '../../services/systemAdminService.ts';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';
import { ReceiptBackupSettingsCard } from '../../components/receiptBackup/ReceiptBackupSettingsCard.tsx';
import { SupportCodeCard } from '../../components/settings/SupportCodeCard.tsx';
import { PushSettingsCard } from '../../components/settings/PushSettingsCard.tsx';

export interface SystemSettingsTabProps {
  lang: Lang;
  userUid?: string;
  userEmail?: string;
  onToast?: (msg: string) => void;
  isOnline: boolean;
  isLocalMode?: boolean;
  signingInGoogle?: boolean;
  onRequestGoogleSignIn?: () => void;
  localSyncCount?: number;
  onOpenLocalSyncModal?: () => void;
  onClearAllLocalData?: () => Promise<void> | void;
  onlineStatusLabel: string;
  offlineStatusLabel: string;
  workspacesCount: number;
  workspace: Workspace | undefined;
  exportSystemStatus: string;
  exportingSystem: boolean;
  onExportFullSystem: () => void;
  onOpenImportDbModal?: () => void;
  offlineQueue: OfflineQueuedTx[];
  cachedWsCount: number;
  clearingCache: boolean;
  onOpenOfflineSync?: () => void;
  onClearLocalCache: () => void;
  platform: {
    isNativeCapacitor: boolean;
    supportsWebShare: boolean;
    supportsBarcodeDetector: boolean;
  };
  advancedMode: boolean;
  simulatedOffline: boolean;
  onToggleAdvancedMode: () => void;
  onToggleSimulatedOffline: () => void;
  onResetLocalPreferences: () => void;
  renderSwitchRow: (opts: {
    label: string;
    hint?: string;
    checked: boolean;
    onToggle: () => void;
    amber?: boolean;
    dimmed?: boolean;
  }) => React.ReactNode;
}

export const SystemSettingsTab: React.FC<SystemSettingsTabProps> = ({
  lang,
  userUid = '',
  userEmail = '',
  onToast,
  isOnline,
  isLocalMode = false,
  signingInGoogle = false,
  onRequestGoogleSignIn,
  localSyncCount = 0,
  onOpenLocalSyncModal,
  onClearAllLocalData,
  onlineStatusLabel,
  offlineStatusLabel,
  workspacesCount,
  workspace,
  exportSystemStatus,
  exportingSystem,
  onExportFullSystem,
  onOpenImportDbModal,
  offlineQueue,
  cachedWsCount,
  clearingCache,
  onOpenOfflineSync,
  onClearLocalCache,
  platform,
  advancedMode,
  simulatedOffline,
  onToggleAdvancedMode,
  onToggleSimulatedOffline,
  onResetLocalPreferences,
  renderSwitchRow,
}) => {
  const [confirmWipeLocal, setConfirmWipeLocal] = useState(false);
  const [wipingLocal, setWipingLocal] = useState(false);

  const [fbCategory, setFbCategory] = useState<SystemFeedbackCategory>('BUG');
  const [fbMessage, setFbMessage] = useState('');
  const [fbContact, setFbContact] = useState(() => userEmail || '');
  const [fbIncludeDiag, setFbIncludeDiag] = useState(true);
  const [sendingFeedback, setSendingFeedback] = useState(false);
  const [feedbackSentOnce, setFeedbackSentOnce] = useState(false);

  const handleCategoryChange = (next: SystemFeedbackCategory) => {
    setFbCategory(next);
    setFbIncludeDiag(next === 'BUG');
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userUid || isLocalMode) return;
    setSendingFeedback(true);
    try {
      const { submitUserFeedback } = await import('../../services/systemAdminService.ts');
      await submitUserFeedback({
        uid: userUid,
        category: fbCategory,
        message: fbMessage,
        contact: fbContact,
        includeDiagnostics: fbIncludeDiag,
        platformLabel: platform.isNativeCapacitor ? 'Mobile App' : 'Web',
      });
      setFbMessage('');
      setFeedbackSentOnce(true);
      onToast?.(
        lang === 'vi'
          ? 'Cảm ơn bạn! Góp ý đã được gửi tới đội ngũ phát triển.'
          : 'Thank you! Your feedback has been sent.',
      );
    } catch (err) {
      onToast?.((err as Error).message);
    } finally {
      setSendingFeedback(false);
    }
  };

  return (
  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
    <div className="lg:col-span-7 space-y-4">
      <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900">
            {lang === 'vi' ? 'Ứng dụng & Đồng bộ' : 'App & Cloud Sync'}
          </span>
          <span
            className={`text-xs font-semibold inline-flex items-center gap-1.5 ${
              isOnline ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            <span>{isOnline ? onlineStatusLabel : offlineStatusLabel}</span>
          </span>
        </div>
        <PWAInstallButton lang={lang} />
      </div>

      <ReceiptBackupSettingsCard lang={lang} onToast={onToast} />

      {/* Account / Local Device Backup & Restore */}
      <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Database className="w-4 h-4 text-brand" />
              <span>
                {isLocalMode
                  ? lang === 'vi'
                    ? 'Sao lưu & Khôi phục dữ liệu trên máy'
                    : 'Local Device Backup & Restore'
                  : lang === 'vi'
                    ? 'Sao lưu & Khôi phục theo tài khoản'
                    : 'Account Backup & Restore'}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {lang === 'vi'
                ? `Xuất toàn bộ ${workspacesCount} quỹ thuộc ${isLocalMode ? 'thiết bị này' : 'tài khoản của bạn'} (bao gồm quỹ đang hoạt động và đã lưu trữ) ra 1 tệp JSON, hoặc khôi phục từ tệp sao lưu.`
                : `Export all ${workspacesCount} workspaces in your ${isLocalMode ? 'local device storage' : 'account'} (active & archived) into a single JSON backup, or restore from a JSON file.`}
            </p>
          </div>
        </div>

        {exportSystemStatus && (
          <div className="text-xs text-brand bg-sky-50 border border-sky-200/80 rounded-xl px-3 py-2 font-medium">
            {exportSystemStatus}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={exportingSystem || workspacesCount === 0}
            onClick={onExportFullSystem}
            className="min-h-[42px] px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold shadow-xs inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>
              {exportingSystem
                ? lang === 'vi'
                  ? 'Đang xuất sao lưu...'
                  : 'Exporting backup...'
                : lang === 'vi'
                  ? `Xuất toàn bộ (${workspacesCount} quỹ · .json)`
                  : `Export All (${workspacesCount} funds · .json)`}
            </span>
          </button>

          {onOpenImportDbModal && (
            <button
              type="button"
              disabled={exportingSystem}
              onClick={onOpenImportDbModal}
              className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <UploadCloud className="w-4 h-4 text-brand" />
              <span>
                {lang === 'vi' ? 'Nhập / Khôi phục (.json)' : 'Import / Restore (.json)'}
              </span>
            </button>
          )}
        </div>
      </div>

      {isLocalMode ? (
        <div className="bg-sky-50/80 border border-sky-200 rounded-2xl p-4 sm:p-5 space-y-3.5 shadow-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <HardDrive className="w-4 h-4 text-brand" />
                <span>
                  {lang === 'vi'
                    ? 'Lưu trữ trên máy & Đồng bộ Cloud'
                    : 'Local Device Storage & Cloud Sync'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                {lang === 'vi'
                  ? `Hiện đang lưu ${workspacesCount} quỹ trong IndexedDB ngay trên trình duyệt của thiết bị này.`
                  : `Currently storing ${workspacesCount} fund(s) in IndexedDB directly on this device.`}
              </p>
            </div>
            <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-white border border-sky-200 text-[11px] font-semibold text-sky-800">
              IndexedDB
            </span>
          </div>

          {onRequestGoogleSignIn && (
            <button
              type="button"
              disabled={signingInGoogle}
              onClick={onRequestGoogleSignIn}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
            >
              <CloudUpload className="w-4 h-4" />
              <span>
                {signingInGoogle
                  ? lang === 'vi'
                    ? 'Đang kết nối Google...'
                    : 'Signing in with Google...'
                  : lang === 'vi'
                    ? 'Đăng nhập Google & đẩy dữ liệu lên Cloud'
                    : 'Sign in with Google & Sync to Cloud'}
              </span>
            </button>
          )}

          {onClearAllLocalData && (
            <div className="pt-2 border-t border-sky-200/80 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-slate-600">
                {lang === 'vi'
                  ? 'Nên tải tệp sao lưu JSON trước khi xóa toàn bộ dữ liệu trên máy.'
                  : 'Download a JSON backup before erasing all local data.'}
              </div>
              {confirmWipeLocal ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={wipingLocal}
                    onClick={() => setConfirmWipeLocal(false)}
                    className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {lang === 'vi' ? 'Hủy' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    disabled={wipingLocal}
                    onClick={async () => {
                      setWipingLocal(true);
                      try {
                        await onClearAllLocalData();
                      } finally {
                        setWipingLocal(false);
                        setConfirmWipeLocal(false);
                      }
                    }}
                    className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {wipingLocal
                        ? '...'
                        : lang === 'vi'
                          ? 'Xác nhận xóa vĩnh viễn'
                          : 'Confirm Erase All'}
                    </span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmWipeLocal(true)}
                  className="h-8 px-3 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Xóa dữ liệu trên máy' : 'Erase Local Data'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <>
          {localSyncCount > 0 && onOpenLocalSyncModal && (
            <div className="bg-sky-50/90 border border-sky-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <CloudUpload className="w-4 h-4 text-brand" />
                  <span>
                    {lang === 'vi'
                      ? `Có ${localSyncCount} quỹ lưu trên máy sẵn sàng đồng bộ`
                      : `${localSyncCount} local fund(s) ready to sync to Cloud`}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {lang === 'vi'
                    ? 'Đưa toàn bộ thành viên, kỳ quỹ, giao dịch và tài khoản từ bộ nhớ cục bộ lên tài khoản Google của bạn.'
                    : 'Upload members, cycles, transactions, and accounts from local storage to your Google Cloud account.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenLocalSyncModal}
                className="shrink-0 min-h-[40px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-2xs"
              >
                <CloudUpload className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Đồng bộ ngay' : 'Sync Now'}</span>
              </button>
            </div>
          )}

          <div className="bg-white border border-slate-200/95 rounded-2xl p-4 sm:p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <HardDrive className="w-4 h-4 text-slate-500" />
                <span>{lang === 'vi' ? 'Bộ nhớ cục bộ' : 'Local Cache'}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {offlineQueue.length > 0 && workspace && onOpenOfflineSync && (
                  <button
                    type="button"
                    onClick={onOpenOfflineSync}
                    className="h-8 px-3 rounded-lg bg-brand/10 text-brand hover:bg-brand/15 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <span>{lang === 'vi' ? 'Mở hàng đợi' : 'Open Queue'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={onClearLocalCache}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{clearingCache ? '...' : lang === 'vi' ? 'Xóa đệm' : 'Clear Cache'}</span>
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-slate-500">{lang === 'vi' ? 'Chờ đồng bộ' : 'Offline Queue'}</div>
                <div className="text-base font-bold font-mono text-slate-900 mt-0.5">
                  {offlineQueue.length}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="text-slate-500">{lang === 'vi' ? 'Quỹ đã lưu đệm' : 'Cached Funds'}</div>
                <div className="text-base font-bold font-mono text-slate-900 mt-0.5">{cachedWsCount}</div>
              </div>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              {lang === 'vi'
                ? 'Thao tác "Xóa đệm" chỉ xóa bản lưu tạm giúp tải lại dữ liệu mới từ đám mây, không xóa các giao dịch đang nằm trong hàng đợi Chờ đồng bộ.'
                : '"Clear Cache" only removes local read snapshots for a fresh reload and never deletes pending offline queue entries.'}
            </p>
          </div>
        </>
      )}
    </div>

    <div className="lg:col-span-5 space-y-4">
      <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <Smartphone className="w-4 h-4 text-emerald-600" />
          <span>{lang === 'vi' ? 'Thiết bị & Tính minh bạch' : 'Device & Integrity'}</span>
        </div>
        <dl className="divide-y divide-slate-100 text-xs">
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-slate-500">{lang === 'vi' ? 'Nền tảng' : 'Platform'}</dt>
            <dd className="font-semibold text-slate-800">
              {platform.isNativeCapacitor
                ? lang === 'vi'
                  ? 'Ứng dụng di động'
                  : 'Mobile App'
                : lang === 'vi'
                  ? 'Trình duyệt web'
                  : 'Web Browser'}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-slate-500">
              {lang === 'vi' ? 'Chia sẻ trực tiếp' : 'Native Share'}
            </dt>
            <dd className="font-semibold text-slate-800">
              {platform.isNativeCapacitor || platform.supportsWebShare
                ? lang === 'vi'
                  ? 'Có hỗ trợ'
                  : 'Supported'
                : lang === 'vi'
                  ? 'Tải ảnh & chép link'
                  : 'Download & Copy'}
            </dd>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <dt className="text-slate-500">{lang === 'vi' ? 'Quét mã QR' : 'QR Scanner'}</dt>
            <dd className="font-semibold text-slate-800">
              {platform.isNativeCapacitor || platform.supportsBarcodeDetector
                ? lang === 'vi'
                  ? 'Camera trực tiếp'
                  : 'Live Camera'
                : lang === 'vi'
                  ? 'Dán chuỗi VietQR'
                  : 'Paste VietQR'}
            </dd>
          </div>
        </dl>
        <div className="pt-2 border-t border-slate-100 flex items-start gap-1.5 text-[11px] text-slate-600 leading-relaxed">
          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
          <span>
            {lang === 'vi'
              ? 'Giao dịch đã duyệt không sửa/xóa ngầm; điều chỉnh luôn ghi nhận bút toán hoàn tác.'
              : 'Confirmed entries cannot be silently altered; adjustments always log reversals.'}
          </span>
        </div>
      </div>

      <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-2.5 shadow-xs">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <ShieldAlert className="w-4 h-4 text-slate-500" />
          <span>
            {lang === 'vi' ? 'Công cụ nâng cao & Tùy chọn máy' : 'Advanced & Device Defaults'}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {renderSwitchRow({
            label: lang === 'vi' ? 'Bật công cụ nâng cao' : 'Enable Advanced Tools',
            hint: lang === 'vi' ? 'Hiện thêm mục thử webhook & chế độ offline.' : 'Enable testing & webhook tools.',
            checked: advancedMode,
            onToggle: onToggleAdvancedMode,
          })}
          {advancedMode && (
            <div className="py-2.5 flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-800">
                {lang === 'vi' ? 'Giả lập mất mạng' : 'Simulate Offline'}
              </span>
              <button
                type="button"
                onClick={onToggleSimulatedOffline}
                className={`h-7 px-3 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 ${
                  simulatedOffline
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                <span>
                  {simulatedOffline ? offlineStatusLabel : lang === 'vi' ? 'Trực tuyến' : 'Online'}
                </span>
              </button>
            </div>
          )}
          <div className="pt-2.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900">
                {lang === 'vi' ? 'Khôi phục tùy chọn mặc định' : 'Reset Default Preferences'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {lang === 'vi'
                  ? 'Đặt lại tiền tệ, mật độ bảng & chế độ riêng tư trên máy này.'
                  : 'Reset currency, table density & privacy toggles on this device.'}
              </div>
            </div>
            <button
              type="button"
              onClick={onResetLocalPreferences}
              className="h-7 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{lang === 'vi' ? 'Đặt lại' : 'Reset'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Voluntary Feedback & Bug Report Card */}
      <form
        onSubmit={(e) => void handleSubmitFeedback(e)}
        className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <MessageSquarePlus className="w-4 h-4 text-brand" />
              <span>{lang === 'vi' ? 'Góp ý & Báo lỗi' : 'Feedback & Bug Report'}</span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              {lang === 'vi'
                ? 'Chỉ nội dung bạn tự điền tại đây mới được gửi đi. Dữ liệu quỹ và số tiền của bạn luôn hoàn toàn riêng tư.'
                : 'Only what you submit here is sent. Your workspace ledgers and amounts always stay strictly private.'}
            </p>
          </div>
        </div>

        {isLocalMode || !userUid ? (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
            <p className="text-xs text-slate-600 leading-relaxed">
              {lang === 'vi'
                ? 'Đăng nhập Google để gửi góp ý hoặc báo lỗi trực tuyến tới quản trị viên.'
                : 'Sign in with Google to send online feedback or bug reports.'}
            </p>
            {onRequestGoogleSignIn && (
              <button
                type="button"
                disabled={signingInGoogle}
                onClick={onRequestGoogleSignIn}
                className="h-8 px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                <span>{lang === 'vi' ? 'Đăng nhập Google' : 'Sign in with Google'}</span>
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'BUG', vi: 'Báo lỗi', en: 'Bug' },
                  { id: 'FEATURE', vi: 'Đề xuất', en: 'Idea' },
                  { id: 'QUESTION', vi: 'Hỏi đáp', en: 'Question' },
                  { id: 'OTHER', vi: 'Khác', en: 'Other' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleCategoryChange(cat.id)}
                  className={`h-8 rounded-lg border text-[11px] font-semibold transition-colors ${
                    fbCategory === cat.id
                      ? 'border-brand bg-sky-50 text-brand'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {lang === 'vi' ? cat.vi : cat.en}
                </button>
              ))}
            </div>

            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={1500}
              value={fbMessage}
              onChange={(e) => setFbMessage(e.target.value)}
              placeholder={
                lang === 'vi'
                  ? 'Mô tả lỗi bạn gặp phải hoặc ý tưởng cải tiến...'
                  : 'Describe an issue or share a suggestion...'
              }
              className="w-full p-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand/25"
            />

            <input
              type="text"
              maxLength={200}
              value={fbContact}
              onChange={(e) => setFbContact(e.target.value)}
              placeholder={
                lang === 'vi'
                  ? 'Email / Zalo liên hệ lại (tùy chọn, có thể để trống)'
                  : 'Contact email / handle (optional)'
              }
              className="w-full h-9 px-2.5 rounded-xl border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-brand/25"
            />

            <label className="flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer leading-relaxed">
              <input
                type="checkbox"
                checked={fbIncludeDiag}
                onChange={(e) => setFbIncludeDiag(e.target.checked)}
                className="mt-0.5 rounded border-slate-300"
              />
              <span>
                {lang === 'vi'
                  ? 'Đính kèm log lỗi kỹ thuật gần nhất (đã che sạch email, số tiền và mã riêng tư)'
                  : 'Include recent technical error log (emails, amounts & tokens redacted)'}
              </span>
            </label>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] text-emerald-700 font-medium">
                {feedbackSentOnce
                  ? lang === 'vi'
                    ? 'Đã gửi thành công!'
                    : 'Sent!'
                  : ''}
              </span>
              <button
                type="submit"
                disabled={sendingFeedback || fbMessage.trim().length < 3}
                className="h-9 px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs font-semibold shadow-xs inline-flex items-center gap-1.5 transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sendingFeedback
                    ? lang === 'vi'
                      ? 'Đang gửi...'
                      : 'Sending...'
                    : lang === 'vi'
                      ? 'Gửi góp ý'
                      : 'Send Feedback'}
                </span>
              </button>
            </div>
          </>
        )}
      </form>

      <PushSettingsCard lang={lang} userUid={userUid} isLocalMode={isLocalMode} onToast={onToast} />
      <SupportCodeCard lang={lang} userUid={userUid} isLocalMode={isLocalMode} onToast={onToast} />
    </div>
  </div>
  );
};
