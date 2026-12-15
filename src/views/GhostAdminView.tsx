import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Bot,
  FileWarning,
  Globe,
  History,
  LifeBuoy,
  MessageSquare,
  RefreshCw,
  Terminal,
  UploadCloud,
} from 'lucide-react';
import {
  bulkDeleteSystemErrorLogs,
  DEFAULT_SYSTEM_GLOBAL_CONFIG,
  deleteAdminInvite,
  deleteSystemErrorLog,
  deleteSystemFeedbackAdmin,
  fetchAdminInvitesPage,
  fetchAdminOverviewData,
  fetchAdminPublicCyclesPage,
  fetchSystemAdminLogsPage,
  fetchSystemErrorLogsPage,
  fetchSystemFeedbacksPage,
  fetchSystemGlobalConfig,
  isSuperAdminRole,
  revokeAdminPublicCycle,
  saveSystemGlobalConfig,
  setAdminInviteActive,
  updateMigratedWorkspaceAdmin,
  updateSystemFeedbackAdmin,
  type AdminPageResult,
  type SystemAdminLogRecord,
  type SystemAdminRecord,
  type SystemErrorLogRecord,
  type SystemFeedbackRecord,
  type SystemFeedbackStatus,
  type SystemGlobalConfig,
} from '../services/systemAdminService.ts';
import { downloadAdminCsv, downloadAdminJson } from '../core/adminExport.ts';
import { isValidSupportEmail } from '../core/moderation.ts';
import { lockWorkspaceSharing } from '../services/systemAdmin/moderation.ts';
import { formatText, useDict } from '../i18n/translations.ts';
import { askConfirm, ConfirmHost } from '../components/ConfirmHost.tsx';
import { DatabaseImportModal } from '../components/DatabaseImportModal.tsx';
import { emitToast, ToastHost } from '../components/ToastHost.tsx';
import { GhostAuditLogsTab } from '../components/ghost/GhostAuditLogsTab.tsx';
import { GhostConfigTab } from '../components/ghost/GhostConfigTab.tsx';
import { GhostErrorsTab } from '../components/ghost/GhostErrorsTab.tsx';
import { GhostFeedbackTab } from '../components/ghost/GhostFeedbackTab.tsx';
import { GhostMigrationTab } from '../components/ghost/GhostMigrationTab.tsx';
import { GhostOverviewTab } from '../components/ghost/GhostOverviewTab.tsx';
import { GhostSharesTab } from '../components/ghost/GhostSharesTab.tsx';
import { ModerationDialog } from '../components/ghost/ModerationDialog.tsx';
import { SupportLookupPanel } from '../components/ghost/SupportLookupPanel.tsx';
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

interface PaginatedSlice<T> {
  items: T[];
  cursor: string | null;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
}

const PAGE_SIZE = 50;

function emptySlice<T>(): PaginatedSlice<T> {
  return {
    items: [],
    cursor: null,
    hasMore: false,
    loaded: false,
    loading: false,
    loadingMore: false,
  };
}

function mergeUniqueByKey<T>(prev: T[], next: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set(prev.map(keyOf));
  const merged = [...prev];
  for (const item of next) {
    const key = keyOf(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }
  return merged;
}

export const GhostAdminView: React.FC<GhostAdminViewProps> = ({
  user,
  adminRecord,
  lang,
  onExitGhost,
}) => {
  const ghostDict = useDict(lang).ghost;
  const portal = ghostDict.portal;
  const moderationText = ghostDict.moderation;
  const supportText = ghostDict.support;
  const canMutate = isSuperAdminRole(adminRecord);

  const [activeTab, setActiveTab] = useState<GhostTab>('overview');
  const [supportRequest, setSupportRequest] = useState<{ feedbackId: string; key: number } | undefined>();

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [healthReloadKey, setHealthReloadKey] = useState(0);
  const [admins, setAdmins] = useState<SystemAdminRecord[]>([]);
  const [pendingWorkspaces, setPendingWorkspaces] = useState<Workspace[]>([]);
  const [config, setConfig] = useState<SystemGlobalConfig>(DEFAULT_SYSTEM_GLOBAL_CONFIG);
  // Bản đã lưu, để khung lượt dùng AI không tải lại theo từng phím gõ trong form.
  const [savedConfig, setSavedConfig] = useState<SystemGlobalConfig>(DEFAULT_SYSTEM_GLOBAL_CONFIG);
  const [vipUidsDraft, setVipUidsDraft] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  const [publicCyclesSlice, setPublicCyclesSlice] = useState<PaginatedSlice<PublicCycleProjection>>(emptySlice);
  const [invitesSlice, setInvitesSlice] = useState<PaginatedSlice<WorkspaceInvite>>(emptySlice);
  const [errorLogsSlice, setErrorLogsSlice] = useState<PaginatedSlice<SystemErrorLogRecord>>(emptySlice);
  const [feedbacksSlice, setFeedbacksSlice] = useState<PaginatedSlice<SystemFeedbackRecord>>(emptySlice);
  const [adminLogsSlice, setAdminLogsSlice] = useState<PaginatedSlice<SystemAdminLogRecord>>(emptySlice);

  const [sharesSearch, setSharesSearch] = useState('');
  const [sharingLockTarget, setSharingLockTarget] = useState<{ workspaceId: string; name: string } | null>(null);
  const [errorSourceFilter, setErrorSourceFilter] = useState<'ALL' | SystemErrorLogRecord['source']>('ALL');
  const [deletingBulkErrors, setDeletingBulkErrors] = useState(false);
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

  const syncFeedbackDrafts = useCallback((records: SystemFeedbackRecord[]) => {
    setFeedbackNotesDraft((prev) => {
      const next = { ...prev };
      for (const f of records) {
        if (!(f.id in next)) {
          next[f.id] = f.admin_note || '';
        }
      }
      return next;
    });
  }, []);

  const loadPageInto = useCallback(
    async <T,>(
      setSlice: React.Dispatch<React.SetStateAction<PaginatedSlice<T>>>,
      fetcher: (opts: { pageSize: number; cursor?: string | null }) => Promise<AdminPageResult<T>>,
      keyOf: (item: T) => string,
      cursor: string | null = null,
      onItems?: (items: T[]) => void,
    ) => {
      const append = cursor !== null;
      setSlice((prev) => ({
        ...prev,
        ...(append ? { loadingMore: true } : { loading: true }),
      }));
      try {
        const res = await fetcher({ pageSize: PAGE_SIZE, cursor });
        onItems?.(res.items);
        setSlice((prev) => ({
          items: append ? mergeUniqueByKey(prev.items, res.items, keyOf) : res.items,
          cursor: res.nextCursor,
          hasMore: res.hasMore,
          loaded: true,
          loading: false,
          loadingMore: false,
        }));
      } catch (err) {
        emitToast(formatText(portal.loadFailedToast, { message: (err as Error).message }));
        setSlice((prev) => ({ ...prev, loading: false, loadingMore: false, loaded: true }));
      }
    },
    [portal.loadFailedToast],
  );

  const loadOverviewAndConfig = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const [overviewRes, cfgRes] = await Promise.allSettled([
        fetchAdminOverviewData(100),
        fetchSystemGlobalConfig(true, { includeAdminAccess: true }),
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
    } catch (err) {
      emitToast(formatText(portal.loadFailedToast, { message: (err as Error).message }));
    } finally {
      setLoadingOverview(false);
    }
  }, [portal.loadFailedToast]);

  const loadFeedbackFirstPage = useCallback(
    () =>
      loadPageInto(
        setFeedbacksSlice,
        fetchSystemFeedbacksPage,
        (f) => f.id,
        null,
        syncFeedbackDrafts,
      ),
    [loadPageInto, syncFeedbackDrafts],
  );

  const loadSharesFirstPage = useCallback(
    () =>
      Promise.all([
        loadPageInto(setPublicCyclesSlice, fetchAdminPublicCyclesPage, (p) => p.public_token, null),
        loadPageInto(setInvitesSlice, fetchAdminInvitesPage, (i) => i.join_token, null),
      ]),
    [loadPageInto],
  );

  const loadErrorsFirstPage = useCallback(
    () => loadPageInto(setErrorLogsSlice, fetchSystemErrorLogsPage, (e) => e.id, null),
    [loadPageInto],
  );

  const loadAdminLogsFirstPage = useCallback(
    () => loadPageInto(setAdminLogsSlice, fetchSystemAdminLogsPage, (l) => l.id, null),
    [loadPageInto],
  );

  const refreshLoadedLogsIfVisible = useCallback(async () => {
    if (adminLogsSlice.loaded) {
      await loadAdminLogsFirstPage();
    }
  }, [adminLogsSlice.loaded, loadAdminLogsFirstPage]);

  useEffect(() => {
    void loadOverviewAndConfig();
  }, [loadOverviewAndConfig]);

  useEffect(() => {
    if (activeTab === 'feedback' && !feedbacksSlice.loaded && !feedbacksSlice.loading) {
      void loadFeedbackFirstPage();
    } else if (activeTab === 'shares') {
      if (!publicCyclesSlice.loaded && !publicCyclesSlice.loading) {
        void loadPageInto(setPublicCyclesSlice, fetchAdminPublicCyclesPage, (p) => p.public_token, null);
      }
      if (!invitesSlice.loaded && !invitesSlice.loading) {
        void loadPageInto(setInvitesSlice, fetchAdminInvitesPage, (i) => i.join_token, null);
      }
    } else if (activeTab === 'errors' && !errorLogsSlice.loaded && !errorLogsSlice.loading) {
      void loadErrorsFirstPage();
    } else if (activeTab === 'logs' && !adminLogsSlice.loaded && !adminLogsSlice.loading) {
      void loadAdminLogsFirstPage();
    }
  }, [
    activeTab,
    feedbacksSlice.loaded,
    feedbacksSlice.loading,
    publicCyclesSlice.loaded,
    publicCyclesSlice.loading,
    invitesSlice.loaded,
    invitesSlice.loading,
    errorLogsSlice.loaded,
    errorLogsSlice.loading,
    adminLogsSlice.loaded,
    adminLogsSlice.loading,
    loadFeedbackFirstPage,
    loadPageInto,
    loadErrorsFirstPage,
    loadAdminLogsFirstPage,
  ]);

  const handleRefresh = useCallback(async () => {
    setHealthReloadKey((k) => k + 1);
    const jobs: Array<Promise<unknown>> = [loadOverviewAndConfig()];
    if (activeTab === 'feedback') jobs.push(loadFeedbackFirstPage());
    else setFeedbacksSlice((prev) => ({ ...prev, loaded: false }));

    if (activeTab === 'shares') jobs.push(loadSharesFirstPage());
    else {
      setPublicCyclesSlice((prev) => ({ ...prev, loaded: false }));
      setInvitesSlice((prev) => ({ ...prev, loaded: false }));
    }

    if (activeTab === 'errors') jobs.push(loadErrorsFirstPage());
    else setErrorLogsSlice((prev) => ({ ...prev, loaded: false }));

    if (activeTab === 'logs') jobs.push(loadAdminLogsFirstPage());
    else setAdminLogsSlice((prev) => ({ ...prev, loaded: false }));

    await Promise.allSettled(jobs);
  }, [
    activeTab,
    loadOverviewAndConfig,
    loadFeedbackFirstPage,
    loadSharesFirstPage,
    loadErrorsFirstPage,
    loadAdminLogsFirstPage,
  ]);

  const openFeedbackSender = (feedbackId: string) => {
    setSupportRequest((prev) => ({ feedbackId, key: (prev?.key ?? 0) + 1 }));
    setActiveTab('support');
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canMutate) return;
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
      emitToast(portal.config.savedToast);
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.config.saveError, { message: (err as Error).message }));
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
    if (!canMutate) return;
    if (!editingPendingClaim || editingArchived) {
      const ok = await askConfirm({
        message: portal.migration.confirmSave,
        lang,
        confirmLabel: portal.migration.confirmSaveLabel,
      });
      if (!ok) return;
    }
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
      emitToast(portal.migration.savedToast);
      await Promise.all([loadOverviewAndConfig(), refreshLoadedLogsIfVisible()]);
    } catch (err) {
      emitToast(formatText(portal.migration.saveError, { message: (err as Error).message }));
    } finally {
      setSavingWsEdit(false);
    }
  };

  const confirmSharingLock = async (
    target: { workspaceId: string; name: string },
    input: Parameters<typeof lockWorkspaceSharing>[1],
  ) => {
    const result = await lockWorkspaceSharing(target.workspaceId, input);
    setPublicCyclesSlice((prev) => ({
      ...prev,
      items: prev.items.filter((p) => p.workspace_id !== target.workspaceId),
    }));
    setInvitesSlice((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.workspace_id === target.workspaceId ? { ...i, is_active: false } : i)),
    }));
    setSharingLockTarget(null);
    emitToast(
      formatText(moderationText.sharingLockedDone, {
        links: result.removedLinks,
        invites: result.disabledInvites,
      }),
    );
    await refreshLoadedLogsIfVisible();
  };

  const handleRevokePublicCycle = async (publicToken: string) => {
    if (!canMutate) return;
    const ok = await askConfirm({
      message: formatText(portal.shares.confirmRevoke, { token: publicToken }),
      lang,
      confirmLabel: portal.shares.confirmRevokeLabel,
    });
    if (!ok) return;
    try {
      await revokeAdminPublicCycle(publicToken, actor);
      setPublicCyclesSlice((prev) => ({
        ...prev,
        items: prev.items.filter((p) => p.public_token !== publicToken),
      }));
      emitToast(formatText(portal.shares.revokedToast, { token: publicToken }));
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.shares.revokeError, { message: (err as Error).message }));
    }
  };

  const handleToggleInvite = async (inv: WorkspaceInvite) => {
    if (!canMutate) return;
    const nextActive = !inv.is_active;
    if (!nextActive) {
      const ok = await askConfirm({
        message: formatText(portal.shares.confirmLockInvite, { token: inv.join_token }),
        lang,
        confirmLabel: portal.shares.confirmLockInviteLabel,
      });
      if (!ok) return;
    }
    try {
      await setAdminInviteActive(inv.join_token, nextActive, actor);
      setInvitesSlice((prev) => ({
        ...prev,
        items: prev.items.map((i) => (i.join_token === inv.join_token ? { ...i, is_active: nextActive } : i)),
      }));
      emitToast(
        formatText(nextActive ? portal.shares.inviteEnabledToast : portal.shares.inviteLockedToast, {
          token: inv.join_token,
        }),
      );
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.shares.inviteError, { message: (err as Error).message }));
    }
  };

  const handleDeleteInvite = async (joinToken: string) => {
    if (!canMutate) return;
    const ok = await askConfirm({
      message: formatText(portal.shares.confirmDeleteInvite, { token: joinToken }),
      lang,
      confirmLabel: portal.shares.confirmDeleteInviteLabel,
    });
    if (!ok) return;
    try {
      await deleteAdminInvite(joinToken, actor);
      setInvitesSlice((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.join_token !== joinToken),
      }));
      emitToast(formatText(portal.shares.inviteDeletedToast, { token: joinToken }));
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.shares.deleteInviteError, { message: (err as Error).message }));
    }
  };

  const handleDeleteErrorLog = async (id: string) => {
    if (!canMutate) return;
    const ok = await askConfirm({
      message: portal.errors.confirmDeleteOne,
      lang,
      confirmLabel: portal.errors.confirmDeleteLabel,
    });
    if (!ok) return;
    try {
      await deleteSystemErrorLog(id, actor);
      setErrorLogsSlice((prev) => ({
        ...prev,
        items: prev.items.filter((e) => e.id !== id),
      }));
      emitToast(portal.errors.deletedOneToast);
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.errors.deleteError, { message: (err as Error).message }));
    }
  };

  const handleBulkDeleteErrorLogs = async (ids: string[]): Promise<boolean> => {
    if (!canMutate || ids.length === 0) return false;
    const ok = await askConfirm({
      message: formatText(portal.errors.confirmDeleteBulk, { count: ids.length }),
      lang,
      confirmLabel: portal.errors.confirmDeleteLabel,
    });
    if (!ok) return false;
    setDeletingBulkErrors(true);
    try {
      const deletedCount = await bulkDeleteSystemErrorLogs(ids, actor);
      const idSet = new Set(ids);
      setErrorLogsSlice((prev) => ({
        ...prev,
        items: prev.items.filter((e) => !idSet.has(e.id)),
      }));
      emitToast(formatText(portal.errors.deletedBulkToast, { count: deletedCount }));
      await refreshLoadedLogsIfVisible();
      return true;
    } catch (err) {
      emitToast(formatText(portal.errors.deleteError, { message: (err as Error).message }));
      return false;
    } finally {
      setDeletingBulkErrors(false);
    }
  };

  const handleUpdateFeedback = async (fb: SystemFeedbackRecord, status: SystemFeedbackStatus) => {
    try {
      const note = feedbackNotesDraft[fb.id] ?? fb.admin_note ?? '';
      await updateSystemFeedbackAdmin({ id: fb.id, status, adminNote: note, actor });
      setFeedbacksSlice((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === fb.id ? { ...item, status, admin_note: note } : item,
        ),
      }));
      emitToast(formatText(portal.feedback.updatedToast, { status }));
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.feedback.updateError, { message: (err as Error).message }));
    }
  };

  const handleDeleteFeedback = async (id: string) => {
    if (!canMutate) return;
    const ok = await askConfirm({
      message: portal.feedback.confirmDelete,
      lang,
      confirmLabel: portal.feedback.confirmDeleteLabel,
    });
    if (!ok) return;
    try {
      await deleteSystemFeedbackAdmin(id, actor);
      setFeedbacksSlice((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.id !== id),
      }));
      emitToast(portal.feedback.deletedToast);
      await refreshLoadedLogsIfVisible();
    } catch (err) {
      emitToast(formatText(portal.feedback.deleteError, { message: (err as Error).message }));
    }
  };

  const exportFeedbackCsv = (rows: SystemFeedbackRecord[]) => {
    downloadAdminCsv(
      `fundhub_feedback_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { header: 'id', value: (r) => r.id },
        { header: 'created_at', value: (r) => r.created_at },
        { header: 'status', value: (r) => r.status },
        { header: 'category', value: (r) => r.category },
        { header: 'uid', value: (r) => r.uid },
        { header: 'contact', value: (r) => r.contact },
        { header: 'message', value: (r) => r.message },
        { header: 'admin_note', value: (r) => r.admin_note },
      ],
      rows,
    );
    emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'CSV' }));
  };

  const exportErrorsCsv = (rows: SystemErrorLogRecord[]) => {
    downloadAdminCsv(
      `fundhub_errors_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { header: 'id', value: (r) => r.id },
        { header: 'created_at', value: (r) => r.created_at },
        { header: 'source', value: (r) => r.source },
        { header: 'code', value: (r) => r.code },
        { header: 'route', value: (r) => r.route },
        { header: 'uid', value: (r) => r.uid },
        { header: 'message', value: (r) => r.message },
      ],
      rows,
    );
    emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'CSV' }));
  };

  const exportLogsCsv = (rows: SystemAdminLogRecord[]) => {
    downloadAdminCsv(
      `fundhub_admin_logs_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        { header: 'id', value: (r) => r.id },
        { header: 'created_at', value: (r) => r.created_at },
        { header: 'action', value: (r) => r.action },
        { header: 'actor_uid', value: (r) => r.actor_uid },
        { header: 'actor_email', value: (r) => r.actor_email },
        { header: 'target_type', value: (r) => r.target_type },
        { header: 'target_id', value: (r) => r.target_id },
        { header: 'summary', value: (r) => r.summary },
      ],
      rows,
    );
    emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'CSV' }));
  };

  const newFeedbackCount = useMemo(
    () => feedbacksSlice.items.filter((f) => f.status === 'NEW').length,
    [feedbacksSlice.items],
  );

  const isAnyLoading =
    loadingOverview ||
    feedbacksSlice.loading ||
    publicCyclesSlice.loading ||
    invitesSlice.loading ||
    errorLogsSlice.loading ||
    adminLogsSlice.loading;

  const navTabs: Array<{ id: GhostTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'overview', label: portal.tabs.overview, icon: <Activity className="w-4 h-4" /> },
    {
      id: 'feedback',
      label: portal.tabs.feedback,
      icon: <MessageSquare className="w-4 h-4" />,
      badge: feedbacksSlice.loaded ? newFeedbackCount || undefined : undefined,
    },
    { id: 'support', label: supportText.tab, icon: <LifeBuoy className="w-4 h-4" /> },
    {
      id: 'migration',
      label: portal.tabs.migration,
      icon: <UploadCloud className="w-4 h-4" />,
      badge: pendingWorkspaces.length || undefined,
    },
    { id: 'config', label: portal.tabs.config, icon: <Bot className="w-4 h-4" /> },
    {
      id: 'shares',
      label: portal.tabs.shares,
      icon: <Globe className="w-4 h-4" />,
      badge:
        publicCyclesSlice.loaded || invitesSlice.loaded
          ? publicCyclesSlice.items.length + invitesSlice.items.length || undefined
          : undefined,
    },
    {
      id: 'errors',
      label: portal.tabs.errors,
      icon: <FileWarning className="w-4 h-4" />,
      badge: errorLogsSlice.loaded ? errorLogsSlice.items.length || undefined : undefined,
    },
    { id: 'logs', label: portal.tabs.logs, icon: <History className="w-4 h-4" /> },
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
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm font-bold tracking-tight text-white truncate">
                  {portal.brandTitle}
                </h1>
                <span className="text-[10px] font-mono font-semibold uppercase px-1.5 py-0.5 rounded-md bg-emerald-400/20 text-emerald-50 border border-emerald-200/35">
                  {adminRecord.role || 'SUPER_ADMIN'}
                </span>
                {!canMutate && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-400/20 text-amber-50 border border-amber-200/40">
                    {portal.readOnlyBadge}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-sky-100/90 truncate">{actor.email || actor.uid}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isAnyLoading}
              className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isAnyLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{ghostDict.refresh}</span>
            </button>
            <button
              type="button"
              onClick={() => onExitGhost()}
              className="h-9 px-3.5 rounded-xl bg-white text-brand-hover hover:bg-sky-50 text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{portal.backToApp}</span>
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
        {activeTab === 'overview' && (
          <GhostOverviewTab
            lang={lang}
            canMutate={canMutate}
            healthReloadKey={healthReloadKey}
            admins={admins}
            pendingWorkspacesCount={pendingWorkspaces.length}
            publicCyclesCount={publicCyclesSlice.loaded ? publicCyclesSlice.items.length : null}
            invitesCount={invitesSlice.loaded ? invitesSlice.items.length : null}
            newFeedbackCount={feedbacksSlice.loaded ? newFeedbackCount : null}
            totalFeedbackCount={feedbacksSlice.loaded ? feedbacksSlice.items.length : null}
            errorLogsCount={errorLogsSlice.loaded ? errorLogsSlice.items.length : null}
            aiEnabled={config.ai_enabled}
          />
        )}

        {activeTab === 'feedback' && (
          <GhostFeedbackTab
            lang={lang}
            canMutate={canMutate}
            feedbacks={feedbacksSlice.items}
            statusFilter={feedbackStatusFilter}
            notesDraft={feedbackNotesDraft}
            loading={feedbacksSlice.loading}
            hasMore={feedbacksSlice.hasMore}
            loadingMore={feedbacksSlice.loadingMore}
            onChangeFilter={setFeedbackStatusFilter}
            onChangeNote={(id, note) => setFeedbackNotesDraft((prev) => ({ ...prev, [id]: note }))}
            onUpdateStatus={(fb, status) => void handleUpdateFeedback(fb, status)}
            onDelete={(id) => void handleDeleteFeedback(id)}
            onViewSender={openFeedbackSender}
            onLoadMore={() =>
              void loadPageInto(
                setFeedbacksSlice,
                fetchSystemFeedbacksPage,
                (f) => f.id,
                feedbacksSlice.cursor,
                syncFeedbackDrafts,
              )
            }
            onExportCsv={exportFeedbackCsv}
            onExportJson={(rows) => {
              downloadAdminJson(`fundhub_feedback_${new Date().toISOString().slice(0, 10)}.json`, rows);
              emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'JSON' }));
            }}
          />
        )}

        {activeTab === 'migration' && (
          <GhostMigrationTab
            lang={lang}
            canMutate={canMutate}
            pendingWorkspaces={pendingWorkspaces}
            editingWsId={editingWsId}
            editingEmails={editingEmails}
            editingPendingClaim={editingPendingClaim}
            editingArchived={editingArchived}
            savingWsEdit={savingWsEdit}
            onOpenImport={() => setImportModalOpen(true)}
            onStartEdit={startEditMigrationWs}
            onCancelEdit={() => setEditingWsId(null)}
            onChangeEmails={setEditingEmails}
            onChangePendingClaim={setEditingPendingClaim}
            onChangeArchived={setEditingArchived}
            onSaveEdit={(wsId) => void handleSaveMigrationWs(wsId)}
          />
        )}

        {activeTab === 'config' && (
          <GhostConfigTab
            lang={lang}
            canMutate={canMutate}
            userUid={user.uid}
            config={config}
            savedConfig={savedConfig}
            vipUidsDraft={vipUidsDraft}
            savingConfig={savingConfig}
            onChangeConfig={setConfig}
            onChangeVipDraft={setVipUidsDraft}
            onSaveConfig={(e) => void handleSaveConfig(e)}
            onBannerChanged={() => void handleRefresh()}
          />
        )}

        {activeTab === 'shares' && (
          <GhostSharesTab
            lang={lang}
            canMutate={canMutate}
            search={sharesSearch}
            publicCycles={publicCyclesSlice.items}
            invites={invitesSlice.items}
            loading={publicCyclesSlice.loading || invitesSlice.loading}
            hasMorePublicCycles={publicCyclesSlice.hasMore}
            hasMoreInvites={invitesSlice.hasMore}
            loadingMorePublicCycles={publicCyclesSlice.loadingMore}
            loadingMoreInvites={invitesSlice.loadingMore}
            onChangeSearch={setSharesSearch}
            onLockSharing={(target) => setSharingLockTarget(target)}
            onRevokePublicCycle={(token) => void handleRevokePublicCycle(token)}
            onToggleInvite={(inv) => void handleToggleInvite(inv)}
            onDeleteInvite={(token) => void handleDeleteInvite(token)}
            onLoadMorePublicCycles={() =>
              void loadPageInto(
                setPublicCyclesSlice,
                fetchAdminPublicCyclesPage,
                (p) => p.public_token,
                publicCyclesSlice.cursor,
              )
            }
            onLoadMoreInvites={() =>
              void loadPageInto(
                setInvitesSlice,
                fetchAdminInvitesPage,
                (i) => i.join_token,
                invitesSlice.cursor,
              )
            }
          />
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

        {activeTab === 'errors' && (
          <GhostErrorsTab
            lang={lang}
            canMutate={canMutate}
            errorLogs={errorLogsSlice.items}
            sourceFilter={errorSourceFilter}
            loading={errorLogsSlice.loading}
            hasMore={errorLogsSlice.hasMore}
            loadingMore={errorLogsSlice.loadingMore}
            deletingBulk={deletingBulkErrors}
            onChangeSourceFilter={setErrorSourceFilter}
            onDeleteOne={(id) => void handleDeleteErrorLog(id)}
            onBulkDelete={handleBulkDeleteErrorLogs}
            onLoadMore={() =>
              void loadPageInto(
                setErrorLogsSlice,
                fetchSystemErrorLogsPage,
                (e) => e.id,
                errorLogsSlice.cursor,
              )
            }
            onExportCsv={exportErrorsCsv}
            onExportJson={(rows) => {
              downloadAdminJson(`fundhub_errors_${new Date().toISOString().slice(0, 10)}.json`, rows);
              emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'JSON' }));
            }}
          />
        )}

        {/* Luôn giữ trong trang để quay lại tab không tra lại lần nữa (mỗi lần tra là một dòng nhật ký). */}
        <div hidden={activeTab !== 'support'}>
          <SupportLookupPanel
            lang={lang}
            currentUid={user.uid}
            active={activeTab === 'support'}
            feedbackRequest={supportRequest}
            canMutate={canMutate}
          />
        </div>

        {activeTab === 'logs' && (
          <GhostAuditLogsTab
            lang={lang}
            logs={adminLogsSlice.items}
            loading={adminLogsSlice.loading}
            hasMore={adminLogsSlice.hasMore}
            loadingMore={adminLogsSlice.loadingMore}
            onLoadMore={() =>
              void loadPageInto(
                setAdminLogsSlice,
                fetchSystemAdminLogsPage,
                (l) => l.id,
                adminLogsSlice.cursor,
              )
            }
            onExportCsv={exportLogsCsv}
            onExportJson={(rows) => {
              downloadAdminJson(`fundhub_admin_logs_${new Date().toISOString().slice(0, 10)}.json`, rows);
              emitToast(formatText(portal.exportedToast, { count: rows.length, format: 'JSON' }));
            }}
          />
        )}
      </main>

      {/* Exclusive Legacy DB Import Modal for Admin */}
      {importModalOpen && canMutate && (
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
            void loadOverviewAndConfig();
            emitToast(formatText(portal.migration.createdToast, { id: newWsId }));
          }}
          onToast={(msg) => emitToast(msg)}
        />
      )}

      <ConfirmHost />
      <ToastHost />
    </div>
  );
};
