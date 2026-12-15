import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ExternalLink,
  FileWarning,
  Globe,
  History,
  KeyRound,
  LifeBuoy,
  Lock,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Unlock,
  UploadCloud,
} from 'lucide-react';
import {
  DEFAULT_SYSTEM_GLOBAL_CONFIG,
  deleteAdminInvite,
  deleteSystemErrorLog,
  deleteSystemFeedbackAdmin,
  fetchAdminOverviewData,
  fetchAdminPublicShares,
  fetchSystemAdminLogs,
  fetchSystemErrorLogs,
  fetchSystemFeedbacks,
  fetchSystemGlobalConfig,
  revokeAdminPublicCycle,
  saveSystemGlobalConfig,
  setAdminInviteActive,
  SystemAdminLogRecord,
  SystemAdminRecord,
  SystemBannerTone,
  SystemErrorLogRecord,
  SystemFeedbackRecord,
  SystemFeedbackStatus,
  SystemGlobalConfig,
  updateMigratedWorkspaceAdmin,
  updateSystemFeedbackAdmin,
} from '../services/systemAdminService.ts';
import { DatabaseImportModal } from '../components/DatabaseImportModal.tsx';
import { AiUsageTodayCard } from '../components/ghost/AiUsageTodayCard.tsx';
import { PushSendPanel } from '../components/ghost/PushSendPanel.tsx';
import { UsageStatsCard } from '../components/ghost/UsageStatsCard.tsx';
import { SupportLookupPanel } from '../components/ghost/SupportLookupPanel.tsx';
import { ModerationDialog } from '../components/ghost/ModerationDialog.tsx';
import { lockWorkspaceSharing } from '../services/systemAdmin/moderation.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { isValidSupportEmail } from '../core/moderation.ts';
import { emitToast, ToastHost } from '../components/ToastHost.tsx';
import { normalizeSearchText } from '../core/searchText.ts';
import type {
  Lang,
  PublicCycleProjection,
  Workspace,
  WorkspaceInvite,
} from '../types/ledger.ts';

type GhostTab = 'overview' | 'feedback' | 'support' | 'migration' | 'config' | 'shares' | 'errors' | 'logs';

interface GhostAdminViewProps {
  user: User;
  adminRecord: SystemAdminRecord;
  lang: Lang;
  onExitGhost: (targetWorkspaceId?: string) => void;
}

function formatIsoShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mo}/${d.getFullYear()} ${hh}:${mm}`;
}

export const GhostAdminView: React.FC<GhostAdminViewProps> = ({
  user,
  adminRecord,
  lang,
  onExitGhost,
}) => {
  const [activeTab, setActiveTab] = useState<GhostTab>('overview');
  const supportText = useDict(lang).ghost.support;
  const moderationText = useDict(lang).ghost.moderation;
  const [supportRequest, setSupportRequest] = useState<{ feedbackId: string; key: number } | undefined>();
  const openFeedbackSender = (feedbackId: string) => {
    setSupportRequest((prev) => ({ feedbackId, key: (prev?.key ?? 0) + 1 }));
    setActiveTab('support');
  };
  const [loading, setLoading] = useState(true);

  const [admins, setAdmins] = useState<SystemAdminRecord[]>([]);
  const [pendingWorkspaces, setPendingWorkspaces] = useState<Workspace[]>([]);
  const [config, setConfig] = useState<SystemGlobalConfig>(DEFAULT_SYSTEM_GLOBAL_CONFIG);
  // Bản đã lưu, để khung lượt dùng AI không tải lại theo từng phím gõ trong form.
  const [savedConfig, setSavedConfig] = useState<SystemGlobalConfig>(DEFAULT_SYSTEM_GLOBAL_CONFIG);
  const [vipUidsDraft, setVipUidsDraft] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const [publicCycles, setPublicCycles] = useState<PublicCycleProjection[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [errorLogs, setErrorLogs] = useState<SystemErrorLogRecord[]>([]);
  const [feedbacks, setFeedbacks] = useState<SystemFeedbackRecord[]>([]);
  const [adminLogs, setAdminLogs] = useState<SystemAdminLogRecord[]>([]);

  const [sharesSearch, setSharesSearch] = useState('');
  const [sharingLockTarget, setSharingLockTarget] = useState<{ workspaceId: string; name: string } | null>(null);
  const [errorSourceFilter, setErrorSourceFilter] = useState<'ALL' | SystemErrorLogRecord['source']>('ALL');
  const [feedbackStatusFilter, setFeedbackStatusFilter] = useState<'ALL' | SystemFeedbackStatus>('ALL');
  const [feedbackNotesDraft, setFeedbackNotesDraft] = useState<Record<string, string>>({});

  const [importModalOpen, setImportModalOpen] = useState(false);

  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editingEmails, setEditingEmails] = useState('');
  const [editingPendingClaim, setEditingPendingClaim] = useState(false);
  const [editingArchived, setEditingArchived] = useState(false);
  const [savingWsEdit, setSavingWsEdit] = useState(false);

  const actor = useMemo(
    () => ({ uid: user.uid, email: user.email || adminRecord.email || '' }),
    [user.uid, user.email, adminRecord.email],
  );

  // Inject strict noindex meta while inside /ghost
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [overviewRes, cfgRes, sharesRes, errRes, fbRes, logsRes] = await Promise.allSettled([
        fetchAdminOverviewData(100),
        fetchSystemGlobalConfig(true, { includeAdminAccess: true }),
        fetchAdminPublicShares(100),
        fetchSystemErrorLogs(100),
        fetchSystemFeedbacks(100),
        fetchSystemAdminLogs(120),
      ]);

      if (overviewRes.status === 'fulfilled') {
        setAdmins(overviewRes.value.admins);
        setPendingWorkspaces(overviewRes.value.pendingWorkspaces);
      }
      if (cfgRes.status === 'fulfilled') {
        setConfig(cfgRes.value);
        setSavedConfig(cfgRes.value);
        setVipUidsDraft(cfgRes.value.ai_vip_uids.join('\n'));
      }
      if (sharesRes.status === 'fulfilled') {
        setPublicCycles(sharesRes.value.publicCycles);
        setInvites(sharesRes.value.invites);
      }
      if (errRes.status === 'fulfilled') {
        setErrorLogs(errRes.value);
      }
      if (fbRes.status === 'fulfilled') {
        setFeedbacks(fbRes.value);
        const notes: Record<string, string> = {};
        for (const f of fbRes.value) {
          notes[f.id] = f.admin_note || '';
        }
        setFeedbackNotesDraft(notes);
      }
      if (logsRes.status === 'fulfilled') {
        setAdminLogs(logsRes.value);
      }
    } catch (err) {
      emitToast(`Không thể tải dữ liệu quản trị: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidSupportEmail(config.support_email)) {
      emitToast(moderationText.supportEmailInvalid);
      return;
    }
    setSavingConfig(true);
    try {
      const vipList = vipUidsDraft
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await saveSystemGlobalConfig(
        {
          ai_enabled: config.ai_enabled,
          ai_daily_limit: config.ai_daily_limit,
          ai_rpm_limit: config.ai_rpm_limit,
          ai_primary_model: config.ai_primary_model,
          ai_fallback_model: config.ai_fallback_model,
          ai_vip_uids: vipList,
          banner_enabled: config.banner_enabled,
          banner_text_vi: config.banner_text_vi,
          banner_text_en: config.banner_text_en,
          banner_tone: config.banner_tone,
          support_email: config.support_email,
        },
        actor,
      );
      setConfig(saved);
      setSavedConfig(saved);
      setVipUidsDraft(saved.ai_vip_uids.join('\n'));
      emitToast('Đã lưu cấu hình toàn hệ thống.');
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi lưu cấu hình: ${(err as Error).message}`);
    } finally {
      setSavingConfig(false);
    }
  };

  const startEditMigrationWs = (ws: Workspace) => {
    setEditingWsId(ws.id);
    setEditingEmails((ws.member_emails || []).join(', '));
    setEditingPendingClaim(Boolean(ws.migrated_pending_claim));
    setEditingArchived(Boolean(ws.archived));
  };

  const handleSaveMigrationWs = async (wsId: string) => {
    setSavingWsEdit(true);
    try {
      const emails = editingEmails
        .split(/[\n,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      await updateMigratedWorkspaceAdmin({
        workspaceId: wsId,
        memberEmails: emails,
        migratedPendingClaim: editingPendingClaim,
        archived: editingArchived,
        actor,
      });
      setEditingWsId(null);
      emitToast('Đã cập nhật trạng thái di trú quỹ.');
      await loadAll();
    } catch (err) {
      emitToast(`Lỗi cập nhật quỹ: ${(err as Error).message}`);
    } finally {
      setSavingWsEdit(false);
    }
  };

  const confirmSharingLock = async (
    target: { workspaceId: string; name: string },
    input: Parameters<typeof lockWorkspaceSharing>[1],
  ) => {
    const result = await lockWorkspaceSharing(target.workspaceId, input);
    setPublicCycles((prev) => prev.filter((p) => p.workspace_id !== target.workspaceId));
    setInvites((prev) => prev.map((i) => (i.workspace_id === target.workspaceId ? { ...i, is_active: false } : i)));
    setSharingLockTarget(null);
    emitToast(
      formatText(moderationText.sharingLockedDone, {
        links: result.removedLinks,
        invites: result.disabledInvites,
      }),
    );
    setAdminLogs(await fetchSystemAdminLogs(120));
  };

  const handleRevokePublicCycle = async (publicToken: string) => {
    try {
      await revokeAdminPublicCycle(publicToken, actor);
      setPublicCycles((prev) => prev.filter((p) => p.public_token !== publicToken));
      emitToast(`Đã thu hồi khẩn cấp link /p/${publicToken}.`);
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi thu hồi link: ${(err as Error).message}`);
    }
  };

  const handleToggleInvite = async (inv: WorkspaceInvite) => {
    try {
      const nextActive = !inv.is_active;
      await setAdminInviteActive(inv.join_token, nextActive, actor);
      setInvites((prev) =>
        prev.map((i) => (i.join_token === inv.join_token ? { ...i, is_active: nextActive } : i)),
      );
      emitToast(nextActive ? `Đã mở khóa mã mời ${inv.join_token}.` : `Đã khóa mã mời ${inv.join_token}.`);
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi cập nhật mã mời: ${(err as Error).message}`);
    }
  };

  const handleDeleteInvite = async (joinToken: string) => {
    try {
      await deleteAdminInvite(joinToken, actor);
      setInvites((prev) => prev.filter((i) => i.join_token !== joinToken));
      emitToast(`Đã xóa mã mời ${joinToken}.`);
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi xóa mã mời: ${(err as Error).message}`);
    }
  };

  const handleDeleteErrorLog = async (id: string) => {
    try {
      await deleteSystemErrorLog(id, actor);
      setErrorLogs((prev) => prev.filter((e) => e.id !== id));
      emitToast('Đã xóa bản ghi lỗi.');
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi khi xóa log: ${(err as Error).message}`);
    }
  };

  const handleUpdateFeedback = async (fb: SystemFeedbackRecord, status: SystemFeedbackStatus) => {
    try {
      const note = feedbackNotesDraft[fb.id] ?? fb.admin_note ?? '';
      await updateSystemFeedbackAdmin({ id: fb.id, status, adminNote: note, actor });
      setFeedbacks((prev) =>
        prev.map((item) =>
          item.id === fb.id ? { ...item, status, admin_note: note } : item,
        ),
      );
      emitToast(`Đã cập nhật góp ý sang trạng thái ${status}.`);
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi cập nhật góp ý: ${(err as Error).message}`);
    }
  };

  const handleDeleteFeedback = async (id: string) => {
    try {
      await deleteSystemFeedbackAdmin(id, actor);
      setFeedbacks((prev) => prev.filter((item) => item.id !== id));
      emitToast('Đã xóa góp ý.');
      const nextLogs = await fetchSystemAdminLogs(120);
      setAdminLogs(nextLogs);
    } catch (err) {
      emitToast(`Lỗi xóa góp ý: ${(err as Error).message}`);
    }
  };

  const filteredPublicCycles = useMemo(() => {
    const q = normalizeSearchText(sharesSearch);
    if (!q) return publicCycles;
    return publicCycles.filter((p) =>
      normalizeSearchText(`${p.public_token} ${p.workspace_name} ${p.workspace_id} ${p.cycle_name}`).includes(q),
    );
  }, [publicCycles, sharesSearch]);

  const filteredInvites = useMemo(() => {
    const q = normalizeSearchText(sharesSearch);
    if (!q) return invites;
    return invites.filter((inv) =>
      normalizeSearchText(`${inv.join_token} ${inv.workspace_name} ${inv.workspace_id}`).includes(q),
    );
  }, [invites, sharesSearch]);

  const filteredErrorLogs = useMemo(() => {
    if (errorSourceFilter === 'ALL') return errorLogs;
    return errorLogs.filter((e) => e.source === errorSourceFilter);
  }, [errorLogs, errorSourceFilter]);

  const newFeedbackCount = useMemo(
    () => feedbacks.filter((f) => f.status === 'NEW').length,
    [feedbacks],
  );

  const filteredFeedbacks = useMemo(() => {
    if (feedbackStatusFilter === 'ALL') return feedbacks;
    return feedbacks.filter((f) => f.status === feedbackStatusFilter);
  }, [feedbacks, feedbackStatusFilter]);

  const navTabs: Array<{ id: GhostTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'overview', label: 'Tổng quan & Bảo mật', icon: <Activity className="w-4 h-4" /> },
    {
      id: 'feedback',
      label: 'Góp ý & Báo lỗi',
      icon: <MessageSquare className="w-4 h-4" />,
      badge: newFeedbackCount || undefined,
    },
    { id: 'support', label: supportText.tab, icon: <LifeBuoy className="w-4 h-4" /> },
    {
      id: 'migration',
      label: 'Di trú & Khôi phục hộ',
      icon: <UploadCloud className="w-4 h-4" />,
      badge: pendingWorkspaces.length || undefined,
    },
    { id: 'config', label: 'AI & Thông báo', icon: <Bot className="w-4 h-4" /> },
    {
      id: 'shares',
      label: 'Link công khai & Mời',
      icon: <Globe className="w-4 h-4" />,
      badge: publicCycles.length + invites.length || undefined,
    },
    {
      id: 'errors',
      label: 'Telemetry Lỗi',
      icon: <FileWarning className="w-4 h-4" />,
      badge: errorLogs.length || undefined,
    },
    { id: 'logs', label: 'Nhật ký Quản trị', icon: <History className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Brand Blue Admin Header */}
      <header className="sticky top-0 z-30 hero-obsidian text-white border-b border-white/15">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 min-h-[3.75rem] py-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/16 border border-white/25 flex items-center justify-center text-white shrink-0 shadow-xs">
              <Terminal className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-bold tracking-tight text-white truncate">
                  FundHub Ghost Control
                </h1>
                <span className="text-[10px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded-md bg-emerald-400/20 text-emerald-50 border border-emerald-200/35">
                  {adminRecord.role || 'SUPER_ADMIN'}
                </span>
              </div>
              <p className="text-[11px] text-sky-100/90 truncate">{actor.email || actor.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Làm mới</span>
            </button>
            <button
              type="button"
              onClick={() => onExitGhost()}
              className="h-9 px-3.5 rounded-xl bg-white text-brand-hover hover:bg-sky-50 text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Về FundHub</span>
            </button>
          </div>
        </div>

        {/* Tab Ribbon */}
        <div className="border-t border-white/15">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto py-2 scrollbar-none">
            {navTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-white text-brand-hover shadow-xs'
                      : 'text-sky-100/90 hover:text-white hover:bg-white/15'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  {tab.badge !== undefined && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold leading-none ${
                        active
                          ? 'bg-sky-100 text-brand-hover'
                          : 'bg-white/18 text-white'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        {/* MODULE 1 OVERVIEW: SYSTEM HEALTH & ZERO-ACCESS PRIVACY */}
        {activeTab === 'overview' && (
          <div className="space-y-6">
            <UsageStatsCard lang={lang} />

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-sky-600" />
                  <span>System Admins</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {admins.filter((a) => a.active).length}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">Cấu hình qua Firebase Console</div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                  <UploadCloud className="w-3.5 h-3.5 text-amber-600" />
                  <span>Quỹ chờ chủ nhận</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-amber-700">{pendingWorkspaces.length}</div>
                <div className="mt-1 text-[11px] text-slate-500">migrated_pending_claim == true</div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Link công khai & Mời</span>
                </div>
                <div className="mt-2 text-2xl font-bold text-slate-900">
                  {publicCycles.length + invites.length}
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {publicCycles.length} link /p · {invites.length} mã /join
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                <div className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Góp ý mới & Trạng thái AI</span>
                </div>
                <div className="mt-2 text-lg font-bold text-slate-900">
                  {newFeedbackCount} mới / {feedbacks.length} thư
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  AI: {config.ai_enabled ? 'Bật' : 'Tắt'} · {errorLogs.length} error logs
                </div>
              </div>
            </div>

            {/* Zero-Access Privacy Architecture Card */}
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 flex items-start gap-3.5">
              <ShieldCheck className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="text-sm font-bold text-emerald-950">
                  Cam kết Zero-Access Privacy (Khóa đọc dữ liệu riêng tư ở tầng Database Rules)
                </h2>
                <p className="text-xs text-emerald-900 leading-relaxed">
                  Tài khoản System Admin chỉ quản lý cấu hình hệ thống, di trú hộ (<code className="px-1 py-0.5 rounded bg-emerald-100">migrated_pending_claim</code>), link vốn đã công khai, và log lỗi ẩn danh.{' '}
                  <strong>
                    Admin hoàn toàn KHÔNG có quyền đọc hồ sơ cá nhân (`/users`), giao dịch, số dư, tài khoản ngân hàng hay Google Drive của bất kỳ quỹ nào khác.
                  </strong>{' '}
                  Ngay khi chủ quỹ thật vào nhận quỹ di trú, quyền truy cập của Admin trên quỹ đó tự động đóng lại.
                </p>
              </div>
            </div>

            {/* Console Setup & Admin Registry */}
            <div className="bg-gradient-to-br from-white via-sky-50/60 to-sky-50 text-slate-900 rounded-2xl p-4 sm:p-5 border border-sky-200/90 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-bold text-brand-hover uppercase tracking-wider">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>Danh sách /system_admins cấu hình trên Firebase Console</span>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">
                  Quyền quản trị chỉ sửa được bằng tay trong Firestore Console (collection{' '}
                  <code className="px-1.5 py-0.5 rounded bg-sky-100/80 border border-sky-200/80 text-sky-900 font-mono">
                    system_admins/{'{uid}'}
                  </code>{' '}
                  với{' '}
                  <code className="px-1.5 py-0.5 rounded bg-emerald-100/80 border border-emerald-200/80 text-emerald-800 font-mono">
                    active: true
                  </code>
                  ).
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {admins.map((a) => (
                  <span
                    key={a.uid}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-mono font-medium border ${
                      a.active
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                        : 'bg-slate-100 border-slate-200 text-slate-500'
                    }`}
                  >
                    {a.email || a.uid} ({a.active ? 'active' : 'off'})
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* MODULE 2: VOLUNTARY FEEDBACK INBOX */}
        {activeTab === 'feedback' && (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-sky-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Hộp thư Góp ý & Báo lỗi tự nguyện ({filteredFeedbacks.length})
                </h2>
              </div>
              <select
                value={feedbackStatusFilter}
                onChange={(e) => setFeedbackStatusFilter(e.target.value as 'ALL' | SystemFeedbackStatus)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="NEW">Mới (NEW)</option>
                <option value="REVIEWED">Đang xem (REVIEWED)</option>
                <option value="RESOLVED">Đã xử lý (RESOLVED)</option>
              </select>
            </div>
            <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto">
              {filteredFeedbacks.map((fb) => (
                <div key={fb.id} className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold">
                          {fb.category}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            fb.status === 'NEW'
                              ? 'bg-amber-100 text-amber-800'
                              : fb.status === 'REVIEWED'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {fb.status}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {formatIsoShort(fb.created_at)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-900 whitespace-pre-wrap break-words">{fb.message}</p>
                      <div className="text-[11px] text-slate-500 font-mono">
                        UID: {fb.uid}
                        {fb.contact ? ` · Liên hệ: ${fb.contact}` : ''}
                      </div>
                      {fb.uid && (
                        <button
                          type="button"
                          onClick={() => openFeedbackSender(fb.id)}
                          className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-sky-700 inline-flex items-center gap-1"
                        >
                          <LifeBuoy className="w-3 h-3" />
                          <span>{supportText.viewSender}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {fb.diagnostic_summary && (
                    <pre className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 text-[11px] font-mono whitespace-pre-wrap break-words overflow-x-auto">
                      {fb.diagnostic_summary}
                    </pre>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      maxLength={500}
                      value={feedbackNotesDraft[fb.id] ?? ''}
                      onChange={(e) =>
                        setFeedbackNotesDraft((prev) => ({ ...prev, [fb.id]: e.target.value }))
                      }
                      placeholder="Ghi chú xử lý nội bộ..."
                      className="flex-1 h-8 px-2.5 rounded-lg border border-slate-200 text-xs"
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleUpdateFeedback(fb, 'REVIEWED')}
                        className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        Đang xem
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleUpdateFeedback(fb, 'RESOLVED')}
                        className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                      >
                        Đã xử lý
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFeedback(fb.id)}
                        aria-label={`Xóa góp ý ${fb.id}`}
                        className="h-8 w-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {filteredFeedbacks.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  Chưa có góp ý hoặc báo lỗi nào khớp bộ lọc.
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODULE 3: MIGRATION & LEGACY IMPORT */}
        {activeTab === 'migration' && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  Di trú DB Hệ thống cũ & Quản lý Quỹ khôi phục hộ
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Tính năng đọc file dump DB cũ (<code className="text-sky-700">parseOldDatabase</code>) và gán hộ chủ quỹ (<code className="text-sky-700">__MIGRATOR__</code>) chỉ hoạt động tại đây. Người dùng ngoài hệ thống chỉ khôi phục được file sao lưu chuẩn FundHub.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModalOpen(true)}
                className="min-h-[42px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center justify-center gap-2 shrink-0 shadow-xs"
              >
                <UploadCloud className="w-4 h-4" />
                <span>Mở trình Import DB Cũ (.json)</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Quỹ đang chờ chủ thật vào nhận ({pendingWorkspaces.length})
                </h3>
                <span className="text-[11px] text-slate-500">
                  Khi tắt cờ chờ nhận, quyền Admin trên quỹ đó sẽ tự động đóng lại
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {pendingWorkspaces.map((ws) => {
                  const isEditing = editingWsId === ws.id;
                  return (
                    <div key={ws.id} className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900">{ws.name}</span>
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">
                              Đang chờ chủ quỹ nhận
                            </span>
                            {ws.archived && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-700">
                                Đã lưu trữ
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            ID: {ws.id} · UIDs: {ws.member_uids.length} · Emails nhận: {(ws.member_emails || []).join(', ') || 'Chưa có'}
                          </div>
                        </div>

                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => startEditMigrationWs(ws)}
                            className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            Chỉnh email / trạng thái
                          </button>
                        )}
                      </div>

                      {isEditing && (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Danh sách email được phép auto-claim (cách nhau bằng dấu phẩy hoặc xuống dòng):
                            </label>
                            <textarea
                              rows={2}
                              value={editingEmails}
                              onChange={(e) => setEditingEmails(e.target.value)}
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-4 text-xs">
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editingPendingClaim}
                                onChange={(e) => setEditingPendingClaim(e.target.checked)}
                              />
                              <span>Giữ trạng thái chờ nhận (`migrated_pending_claim`)</span>
                            </label>
                            <label className="inline-flex items-center gap-2 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editingArchived}
                                onChange={(e) => setEditingArchived(e.target.checked)}
                              />
                              <span>Lưu trữ quỹ (`archived`)</span>
                            </label>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingWsId(null)}
                              className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600"
                            >
                              Hủy
                            </button>
                            <button
                              type="button"
                              disabled={savingWsEdit}
                              onClick={() => void handleSaveMigrationWs(ws.id)}
                              className="h-8 px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold shadow-xs disabled:opacity-50"
                            >
                              {savingWsEdit ? 'Đang lưu...' : 'Lưu thay đổi'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {pendingWorkspaces.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Không có quỹ nào đang ở trạng thái chờ nhận.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* MODULE 3: GLOBAL SYSTEM CONFIG & AI */}
        {activeTab === 'config' && (
          <div className="space-y-5">
            <form onSubmit={(e) => void handleSaveConfig(e)} className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Bot className="w-5 h-5 text-sky-600" />
                    <h2 className="text-sm font-bold text-slate-900">Điều phối Trợ lý AI (`/api/chat`)</h2>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.ai_enabled}
                      onChange={(e) => setConfig((prev) => ({ ...prev, ai_enabled: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    <span className={config.ai_enabled ? 'text-emerald-700' : 'text-rose-700'}>
                      {config.ai_enabled ? 'Đang bật' : 'Đã tắt khẩn cấp'}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hạn mức / ngày (mỗi user)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={config.ai_daily_limit}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, ai_daily_limit: Number(e.target.value) || 25 }))
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hạn mức / phút (RPM)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={300}
                      value={config.ai_rpm_limit}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, ai_rpm_limit: Number(e.target.value) || 6 }))
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Groq Model ưu tiên (để trống = dùng mặc định của máy chủ)
                  </label>
                  <input
                    type="text"
                    value={config.ai_primary_model}
                    onChange={(e) => setConfig((prev) => ({ ...prev, ai_primary_model: e.target.value }))}
                    placeholder="Ví dụ: llama-3.3-70b-versatile hoặc qwen/qwen3-32b"
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm font-mono"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      Danh sách UID miễn giới hạn (VIP Whitelist, mỗi dòng 1 UID)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const lines = vipUidsDraft
                          .split(/[\n,;]+/)
                          .map((s) => s.trim())
                          .filter(Boolean);
                        if (!lines.includes(user.uid)) {
                          setVipUidsDraft([...lines, user.uid].join('\n'));
                        }
                      }}
                      className="text-[11px] font-semibold text-sky-600 hover:underline"
                    >
                      + Thêm UID của tôi
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={vipUidsDraft}
                    onChange={(e) => setVipUidsDraft(e.target.value)}
                    placeholder="Nhập Firebase UID..."
                    className="w-full p-3 rounded-xl border border-slate-200 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4 flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Megaphone className="w-5 h-5 text-amber-600" />
                      <h2 className="text-sm font-bold text-slate-900">Thông báo toàn hệ thống (Banner)</h2>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.banner_enabled}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, banner_enabled: e.target.checked }))
                        }
                        className="rounded border-slate-300"
                      />
                      <span>{config.banner_enabled ? 'Đang hiển thị' : 'Đang tắt'}</span>
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Mức độ / Màu sắc</label>
                    <select
                      value={config.banner_tone}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          banner_tone: e.target.value as SystemBannerTone,
                        }))
                      }
                      className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm bg-white"
                    >
                      <option value="info">Thông tin (Xanh dương)</option>
                      <option value="warning">Cảnh báo / Bảo trì (Hổ phách)</option>
                      <option value="emerald">Tin mới (Xanh ngọc)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nội dung tiếng Việt
                    </label>
                    <textarea
                      rows={2}
                      value={config.banner_text_vi}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, banner_text_vi: e.target.value }))
                      }
                      placeholder="Ví dụ: Hệ thống vừa tối ưu tốc độ tải trang và nâng cấp AI..."
                      className="w-full p-3 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Nội dung tiếng Anh (tùy chọn)
                    </label>
                    <textarea
                      rows={2}
                      value={config.banner_text_en}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, banner_text_en: e.target.value }))
                      }
                      placeholder="Optional English announcement..."
                      className="w-full p-3 rounded-xl border border-slate-200 text-sm"
                    />
                  </div>
                </div>

                <div className="space-y-1 pt-3 border-t border-slate-100">
                  <label htmlFor="ghost-support-email" className="block text-xs font-semibold text-slate-700">
                    {moderationText.supportEmailLabel}
                  </label>
                  <input
                    id="ghost-support-email"
                    type="email"
                    value={config.support_email}
                    onChange={(e) => setConfig((prev) => ({ ...prev, support_email: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 text-sm"
                  />
                  <p className="text-[11px] text-slate-500">{moderationText.supportEmailHint}</p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div className="text-[11px] text-slate-500">
                    Cập nhật lần cuối: {formatIsoShort(config.updated_at)}
                  </div>
                  <button
                    type="submit"
                    disabled={savingConfig}
                    className="h-10 px-5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-bold inline-flex items-center gap-2 shadow-xs disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{savingConfig ? 'Đang lưu...' : 'Lưu cấu hình hệ thống'}</span>
                  </button>
                </div>
              </div>
            </form>
            <AiUsageTodayCard
              lang={lang}
              aiEnabled={savedConfig.ai_enabled}
              dailyLimit={savedConfig.ai_daily_limit}
              unlimitedUids={savedConfig.ai_vip_uids}
            />
            <PushSendPanel lang={lang} onBannerChanged={() => void loadAll()} />
          </div>
        )}

        {/* MODULE 4: PUBLIC SHARES & INVITES */}
        {activeTab === 'shares' && (
          <div className="space-y-5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={sharesSearch}
                onChange={(e) => setSharesSearch(e.target.value)}
                placeholder="Tìm link chia sẻ công khai (/p/...) hoặc mã mời (/join/...) theo token, tên quỹ, Workspace ID..."
                className="w-full h-11 pl-10 pr-4 rounded-2xl bg-white border border-slate-200 text-sm"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Public Cycles */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">
                    Link Báo cáo Công khai (`/p/:token` · {filteredPublicCycles.length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
                  {filteredPublicCycles.map((pc) => {
                    const exposesBank = Boolean(pc.account_number && !pc.privacy_masked);
                    return (
                      <div key={pc.public_token} className="p-4 flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-slate-900">{pc.workspace_name}</span>
                            <span className="text-[11px] text-slate-500">({pc.cycle_name})</span>
                            {pc.privacy_masked ? (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                Đã che PII
                              </span>
                            ) : exposesBank ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-semibold">
                                Hiện STK công khai
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            /p/{pc.public_token} · Cập nhật: {formatIsoShort(pc.updated_at)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <a
                            href={`/p/${encodeURIComponent(pc.public_token)}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Mở link /p/${pc.public_token}`}
                            className="h-8 w-8 rounded-lg border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center text-slate-600"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setSharingLockTarget({ workspaceId: pc.workspace_id, name: pc.workspace_name })
                            }
                            className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                          >
                            {moderationText.lockSharing}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRevokePublicCycle(pc.public_token)}
                            className="h-8 px-2.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-semibold"
                          >
                            Thu hồi
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {filteredPublicCycles.length === 0 && (
                    <div className="p-6 text-center text-xs text-slate-500">Không có link công khai nào.</div>
                  )}
                </div>
              </div>

              {/* Workspace Invites */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <h2 className="text-sm font-bold text-slate-900">
                    Mã mời Tham gia Nhanh (`/join/:token` · {filteredInvites.length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
                  {filteredInvites.map((inv) => (
                    <div key={inv.join_token} className="p-4 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-slate-900">{inv.workspace_name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              inv.is_active
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {inv.is_active ? 'Đang mở' : 'Đã khóa'}
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                            {inv.default_role}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          /join/{inv.join_token} · Người mời: {inv.inviter_name}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            setSharingLockTarget({ workspaceId: inv.workspace_id, name: inv.workspace_name })
                          }
                          className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                        >
                          {moderationText.lockSharing}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleInvite(inv)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
                        >
                          {inv.is_active ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                          <span>{inv.is_active ? 'Khóa' : 'Mở'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteInvite(inv.join_token)}
                          aria-label={`Xóa mã mời ${inv.join_token}`}
                          className="h-8 w-8 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 inline-flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {filteredInvites.length === 0 && (
                    <div className="p-6 text-center text-xs text-slate-500">Không có mã mời nào.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {sharingLockTarget && (
          <ModerationDialog
            lang={lang}
            mode="lock"
            title={moderationText.lockSharing}
            message={formatText(moderationText.lockSharingConfirm, { name: sharingLockTarget.name })}
            onConfirm={(input) => confirmSharingLock(sharingLockTarget, input)}
            onClose={() => setSharingLockTarget(null)}
          />
        )}

        {/* MODULE 5: CLIENT ERRORS TELEMETRY */}
        {activeTab === 'errors' && (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileWarning className="w-4 h-4 text-rose-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Telemetry Lỗi Client (đã lọc PII & token · {filteredErrorLogs.length})
                </h2>
              </div>
              <select
                value={errorSourceFilter}
                onChange={(e) =>
                  setErrorSourceFilter(e.target.value as 'ALL' | SystemErrorLogRecord['source'])
                }
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="ALL">Tất cả nguồn</option>
                <option value="Firestore">Firestore</option>
                <option value="ErrorBoundary">ErrorBoundary</option>
                <option value="Runtime">Runtime</option>
                <option value="UnhandledRejection">UnhandledRejection</option>
              </select>
            </div>
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {filteredErrorLogs.map((log) => (
                <div key={log.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold">
                        {log.source}
                      </span>
                      {log.code && (
                        <span className="text-[10px] font-mono bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
                          {log.code}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        {formatIsoShort(log.created_at)} · {log.route}
                      </span>
                    </div>
                    <p className="text-xs text-slate-800 break-words font-mono">{log.message}</p>
                    <div className="text-[10px] text-slate-400 font-mono">UID: {log.uid}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDeleteErrorLog(log.id)}
                    aria-label={`Xóa lỗi ${log.id}`}
                    className="h-8 w-8 rounded-lg border border-slate-200 hover:bg-rose-50 hover:text-rose-700 text-slate-500 inline-flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {filteredErrorLogs.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">
                  Chưa ghi nhận lỗi nào từ trình duyệt người dùng.
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODULE 6: ADMIN AUDIT LOGS */}
        {/* Luôn giữ trong trang để quay lại tab không tra lại lần nữa (mỗi lần tra là một dòng nhật ký). */}
        <div hidden={activeTab !== 'support'}>
          <SupportLookupPanel
            lang={lang}
            currentUid={user.uid}
            active={activeTab === 'support'}
            feedbackRequest={supportRequest}
          />
        </div>

        {activeTab === 'logs' && (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Nhật ký thao tác Quản trị (`/system_admin_logs` · {adminLogs.length})
                </h2>
              </div>
              <span className="text-[11px] text-slate-500">Append-only · Không thể sửa/xóa</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
              {adminLogs.map((log) => (
                <div key={log.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 border border-sky-200 text-brand-hover text-[10px] font-mono font-semibold">
                        {log.action}
                      </span>
                      <span className="text-xs font-semibold text-slate-800">{log.summary}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      Admin: {log.actor_email || log.actor_uid} · Target: {log.target_type}/{log.target_id}
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono shrink-0">
                    {formatIsoShort(log.created_at)}
                  </span>
                </div>
              ))}
              {adminLogs.length === 0 && (
                <div className="p-6 text-center text-xs text-slate-500">Chưa có nhật ký thao tác nào.</div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Exclusive Legacy DB Import Modal for Admin */}
      {importModalOpen && (
        <DatabaseImportModal
          isOpen={importModalOpen}
          userUid={user.uid}
          userEmail={user.email || ''}
          userProfile={null}
          isLocalMode={false}
          allowLegacyImport={true}
          lang={lang}
          onClose={() => setImportModalOpen(false)}
          onSelectWorkspace={(newWsId) => {
            setImportModalOpen(false);
            void loadAll();
            emitToast(`Đã tạo quỹ ${newWsId}.`);
          }}
          onToast={(msg) => emitToast(msg)}
        />
      )}

      <ToastHost />
    </div>
  );
};
