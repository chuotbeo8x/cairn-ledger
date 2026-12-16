import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  History,
  KeyRound,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import {
  isWorkspaceWebhookEligible,
  MAX_WEBHOOK_NAME_LEN,
  MAX_WEBHOOKS_PER_WORKSPACE,
  WEBHOOK_WARN_FAILURES,
  WORKSPACE_WEBHOOK_CHANNELS,
  type GenericWebhookPayloadMode,
  type WorkspaceWebhookChannel,
  type WorkspaceWebhookDelivery,
  type WorkspaceWebhookSummary,
} from '../../core/webhookTypes.ts';
import { PlatformBridge } from '../../core/platformBridge.ts';
import {
  createWorkspaceWebhook,
  deleteWorkspaceWebhook,
  listWorkspaceWebhookDeliveries,
  listWorkspaceWebhooks,
  testWorkspaceWebhook,
  updateWorkspaceWebhook,
  webhookErrorMessage,
} from '../../services/webhookService.ts';
import type { Lang, Workspace } from '../../types/ledger.ts';
import { askConfirm } from '../ConfirmHost.tsx';

export interface WorkspaceWebhooksCardProps {
  workspace: Workspace;
  canManage: boolean;
  isLocalMode?: boolean;
  lang: Lang;
  onToast: (msg: string) => void;
}

const CHANNEL_LABELS: Record<WorkspaceWebhookChannel, { vi: string; en: string }> = {
  TELEGRAM: { vi: 'Telegram', en: 'Telegram' },
  DISCORD: { vi: 'Discord', en: 'Discord' },
  SLACK: { vi: 'Slack', en: 'Slack' },
  GOOGLE_CHAT: { vi: 'Google Chat', en: 'Google Chat' },
  SOCCHAT: { vi: 'SocChat', en: 'SocChat' },
  GENERIC: { vi: 'Custom JSON', en: 'Custom JSON' },
};

function channelLabel(channel: WorkspaceWebhookChannel, lang: Lang): string {
  return CHANNEL_LABELS[channel][lang];
}

function channelPlaceholder(channel: WorkspaceWebhookChannel): string {
  if (channel === 'DISCORD') return 'https://discord.com/api/webhooks/123456.../token...';
  if (channel === 'SLACK') return 'https://hooks.slack.com/services/T000/B000/XXX';
  if (channel === 'GOOGLE_CHAT') return 'https://chat.googleapis.com/v1/spaces/.../messages?key=...&token=...';
  if (channel === 'SOCCHAT') return 'https://webhook-socchat.vnpay.vn/api/v2/...';
  return 'https://your-server.example.com/fundhub-webhook';
}

function channelHint(channel: WorkspaceWebhookChannel, lang: Lang): string {
  const vi = lang === 'vi';
  if (channel === 'TELEGRAM') {
    return vi
      ? 'Tạo bot qua @BotFather để lấy Bot Token, thêm bot vào nhóm và điền Chat ID (thường bắt đầu bằng -100...).'
      : 'Create a bot via @BotFather for the Bot Token, add it to your group, and enter the Chat ID (usually starts with -100...).';
  }
  if (channel === 'GOOGLE_CHAT') {
    return vi
      ? 'Mở Space trên Google Chat → Apps & integrations → Webhooks → Add webhook rồi dán đường dẫn vào đây.'
      : 'Open your Google Chat Space → Apps & integrations → Webhooks → Add webhook and paste the URL here.';
  }
  if (channel === 'SOCCHAT') {
    return vi
      ? 'Mở nhóm SocChat → Webhook → + Thêm Webhook → Lưu, rồi chép URL dán vào đây. FundHub tự gửi đúng định dạng SocChat (clientMessageId + text).'
      : 'Open your SocChat group → Webhook → + Add Webhook → Save, then paste the URL here. FundHub sends the SocChat format (clientMessageId + text) automatically.';
  }
  if (channel === 'DISCORD') {
    return vi
      ? 'Mở Cài đặt kênh Discord → Tích hợp (Integrations) → Webhooks → Tạo Webhook và chép URL.'
      : 'Open Discord channel settings → Integrations → Webhooks → Copy Webhook URL.';
  }
  if (channel === 'SLACK') {
    return vi
      ? 'Tạo Incoming Webhook trong Slack App của workspace rồi dán URL bắt đầu bằng https://hooks.slack.com/services/...'
      : 'Create an Incoming Webhook in your Slack workspace app and paste the https://hooks.slack.com/services/... URL.';
  }
  return vi
    ? 'Gửi JSON chuẩn v1 kèm chữ ký X-FundHub-Signature-256 (HMAC-SHA256), tương thích n8n, Make, Zapier hoặc hệ thống nội bộ.'
    : 'Sends JSON v1 signed with X-FundHub-Signature-256 (HMAC-SHA256) for n8n, Make, Zapier, or custom servers.';
}

function formatShortTimestamp(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} ${dd}/${mo}`;
}

export const WorkspaceWebhooksCard: React.FC<WorkspaceWebhooksCardProps> = ({
  workspace,
  canManage,
  isLocalMode = false,
  lang,
  onToast,
}) => {
  const vi = lang === 'vi';
  const eligible = isWorkspaceWebhookEligible(workspace.mode);

  const [hooks, setHooks] = useState<WorkspaceWebhookSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  // Form state (create / edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editingHook, setEditingHook] = useState<WorkspaceWebhookSummary | null>(null);
  const [channel, setChannel] = useState<WorkspaceWebhookChannel>('TELEGRAM');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [botToken, setBotToken] = useState('');
  const [chatId, setChatId] = useState('');
  const [threadId, setThreadId] = useState('');
  const [payloadMode, setPayloadMode] = useState<GenericWebhookPayloadMode>('full');
  const [customTemplate, setCustomTemplate] = useState('{\n  "text": "{{text}}"\n}');
  const [defaultSelected, setDefaultSelected] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [lastTestErrorByHook, setLastTestErrorByHook] = useState<
    Record<string, { code: string; detail: string }>
  >({});

  // One-time secret banner for GENERIC
  const [revealedSecret, setRevealedSecret] = useState<{ hookName: string; secret: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Delivery history
  const [historyOpen, setHistoryOpen] = useState(false);
  const [deliveries, setDeliveries] = useState<WorkspaceWebhookDelivery[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const refreshHooks = useCallback(async () => {
    if (!eligible || !canManage || isLocalMode) return;
    setLoading(true);
    setLoadError('');
    try {
      const list = await listWorkspaceWebhooks(workspace.id);
      setHooks(list);
    } catch (err) {
      setLoadError(webhookErrorMessage(err, lang));
    } finally {
      setLoading(false);
    }
  }, [eligible, canManage, isLocalMode, workspace.id, lang]);

  useEffect(() => {
    setFormOpen(false);
    setEditingHook(null);
    setRevealedSecret(null);
    setLastTestErrorByHook({});
    setHistoryOpen(false);
    setDeliveries([]);
    void refreshHooks();
  }, [refreshHooks]);

  const refreshDeliveries = useCallback(async () => {
    if (!eligible || !canManage || isLocalMode) return;
    setLoadingHistory(true);
    try {
      const list = await listWorkspaceWebhookDeliveries(workspace.id);
      setDeliveries(list);
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setLoadingHistory(false);
    }
  }, [eligible, canManage, isLocalMode, workspace.id, lang, onToast]);

  if (!eligible || !canManage) return null;

  const isArchived = Boolean(workspace.archived);

  const openCreateForm = () => {
    setEditingHook(null);
    setChannel('TELEGRAM');
    setName('');
    setUrl('');
    setBotToken('');
    setChatId('');
    setThreadId('');
    setPayloadMode('full');
    setCustomTemplate('{\n  "text": "{{text}}"\n}');
    setDefaultSelected(true);
    setFormOpen(true);
  };

  const openEditForm = (hook: WorkspaceWebhookSummary) => {
    setEditingHook(hook);
    setChannel(hook.channel);
    setName(hook.name);
    setUrl('');
    setBotToken('');
    setChatId('');
    setThreadId('');
    setPayloadMode(hook.payload_mode ?? 'full');
    setCustomTemplate(hook.custom_template || '{\n  "text": "{{text}}"\n}');
    setDefaultSelected(hook.default_selected);
    setFormOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isArchived) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      onToast(vi ? 'Vui lòng nhập tên gợi nhớ cho kênh.' : 'Please enter a channel name.');
      return;
    }
    if (channel === 'GENERIC' && payloadMode === 'custom_template') {
      try {
        const parsed = JSON.parse(customTemplate);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('not object');
        }
      } catch {
        onToast(
          vi
            ? 'Mẫu JSON chưa đúng cú pháp (phải là đối tượng { ... } hợp lệ).'
            : 'Invalid JSON template (must be a valid JSON object).',
        );
        return;
      }
    }

    setSaving(true);
    try {
      if (editingHook) {
        const hasTargetChange =
          channel === 'TELEGRAM'
            ? Boolean(botToken.trim() || chatId.trim() || threadId.trim())
            : Boolean(url.trim());
        const res = await updateWorkspaceWebhook({
          workspaceId: workspace.id,
          hookId: editingHook.id,
          name: trimmedName,
          defaultSelected,
          ...(channel === 'GENERIC'
            ? {
                payloadMode,
                ...(payloadMode === 'custom_template' ? { customTemplate: customTemplate.trim() } : {}),
              }
            : {}),
          ...(hasTargetChange
            ? channel === 'TELEGRAM'
              ? { botToken: botToken.trim(), chatId: chatId.trim(), threadId: threadId.trim() }
              : { url: url.trim() }
            : {}),
        });
        setHooks((prev) => prev.map((h) => (h.id === res.webhook.id ? res.webhook : h)));
        setFormOpen(false);
        setEditingHook(null);
        onToast(vi ? 'Đã cập nhật kênh webhook.' : 'Webhook channel updated.');
      } else {
        const res = await createWorkspaceWebhook({
          workspaceId: workspace.id,
          name: trimmedName,
          channel,
          defaultSelected,
          ...(channel === 'GENERIC'
            ? {
                payloadMode,
                ...(payloadMode === 'custom_template' ? { customTemplate: customTemplate.trim() } : {}),
              }
            : {}),
          ...(channel === 'TELEGRAM'
            ? { botToken: botToken.trim(), chatId: chatId.trim(), threadId: threadId.trim() }
            : { url: url.trim() }),
        });
        setHooks((prev) => [...prev, res.webhook]);
        setFormOpen(false);
        if (res.signingSecret) {
          setRevealedSecret({ hookName: res.webhook.name, secret: res.signingSecret });
          setCopiedSecret(false);
        }
        onToast(vi ? 'Đã thêm kênh webhook mới.' : 'Webhook channel added.');
      }
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (hook: WorkspaceWebhookSummary) => {
    if (isArchived) return;
    setBusyId(hook.id);
    try {
      const nextStatus = hook.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
      const res = await updateWorkspaceWebhook({
        workspaceId: workspace.id,
        hookId: hook.id,
        status: nextStatus,
      });
      setHooks((prev) => prev.map((h) => (h.id === res.webhook.id ? res.webhook : h)));
      onToast(
        nextStatus === 'ACTIVE'
          ? vi
            ? `Đã bật lại kênh "${hook.name}".`
            : `Resumed "${hook.name}".`
          : vi
            ? `Đã tạm dừng kênh "${hook.name}".`
            : `Paused "${hook.name}".`,
      );
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setBusyId('');
    }
  };

  const handleRotateSecret = async (hook: WorkspaceWebhookSummary) => {
    if (isArchived || hook.channel !== 'GENERIC') return;
    const confirmed = await askConfirm({
      message: vi
        ? `Tạo khóa ký (Signing Secret) mới cho "${hook.name}"? Khóa cũ sẽ ngừng hiệu lực ngay.`
        : `Rotate signing secret for "${hook.name}"? The previous secret will stop working immediately.`,
      lang,
      confirmLabel: vi ? 'Tạo khóa mới' : 'Rotate Secret',
    });
    if (!confirmed) return;

    setBusyId(hook.id);
    try {
      const res = await updateWorkspaceWebhook({
        workspaceId: workspace.id,
        hookId: hook.id,
        rotateSecret: true,
      });
      setHooks((prev) => prev.map((h) => (h.id === res.webhook.id ? res.webhook : h)));
      if (res.signingSecret) {
        setRevealedSecret({ hookName: res.webhook.name, secret: res.signingSecret });
        setCopiedSecret(false);
      }
      onToast(vi ? 'Đã tạo khóa ký mới.' : 'Signing secret rotated.');
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setBusyId('');
    }
  };

  const handleTestHook = async (hook: WorkspaceWebhookSummary) => {
    if (isArchived) return;
    setBusyId(hook.id);
    try {
      const res = await testWorkspaceWebhook({
        workspaceId: workspace.id,
        hookId: hook.id,
        lang,
      });
      if (res.ok) {
        setLastTestErrorByHook((prev) => {
          const next = { ...prev };
          delete next[hook.id];
          return next;
        });
        onToast(
          vi
            ? `Đã gửi tin thử tới "${hook.name}" (${res.result.latency_ms}ms).`
            : `Test sent to "${hook.name}" (${res.result.latency_ms}ms).`,
        );
      } else {
        setLastTestErrorByHook((prev) => ({
          ...prev,
          [hook.id]: {
            code: res.result.error_code || 'ERROR',
            detail: res.result.error_detail || '',
          },
        }));
        onToast(
          vi
            ? `Gửi thử tới "${hook.name}" thất bại (${res.result.error_code || 'Lỗi kết nối'}). Xem chi tiết bên dưới thẻ kênh.`
            : `Test delivery to "${hook.name}" failed (${res.result.error_code || 'Error'}). See details on the card.`,
        );
      }
      await refreshHooks();
      if (historyOpen) void refreshDeliveries();
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteHook = async (hook: WorkspaceWebhookSummary) => {
    if (isArchived) return;
    const confirmed = await askConfirm({
      message: vi
        ? `Xóa kênh webhook "${hook.name}"? Bạn có thể thêm lại sau nếu cần.`
        : `Delete webhook channel "${hook.name}"?`,
      lang,
      confirmLabel: vi ? 'Xóa kênh' : 'Delete',
    });
    if (!confirmed) return;

    setBusyId(hook.id);
    try {
      await deleteWorkspaceWebhook(workspace.id, hook.id);
      setHooks((prev) => prev.filter((h) => h.id !== hook.id));
      if (editingHook?.id === hook.id) {
        setFormOpen(false);
        setEditingHook(null);
      }
      onToast(vi ? 'Đã xóa kênh webhook.' : 'Webhook channel deleted.');
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setBusyId('');
    }
  };

  const handleToggleHistory = () => {
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next) void refreshDeliveries();
  };

  return (
    <div className="bg-white border border-slate-200/95 rounded-2xl p-4 space-y-3 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <Webhook className="w-4 h-4 text-brand shrink-0" />
            <span>{vi ? 'Kênh thông báo Webhook' : 'Webhook Channels'}</span>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
            {vi
              ? 'Gửi nhanh tổng kết quỹ hoặc nhắc đóng quỹ từ Hộp Chia sẻ vào Telegram, Discord, Slack, Google Chat, SocChat hoặc webhook JSON.'
              : 'Manually send fund summaries & reminders from Share Sheet to Telegram, Discord, Slack, Google Chat, SocChat, or JSON webhooks.'}
          </p>
        </div>

        {!isLocalMode && !isArchived && hooks.length < MAX_WEBHOOKS_PER_WORKSPACE && !formOpen && (
          <button
            type="button"
            onClick={openCreateForm}
            className="min-h-[36px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{vi ? 'Thêm kênh' : 'Add'}</span>
          </button>
        )}
      </div>

      {isLocalMode ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          {vi
            ? 'Thông báo qua Webhook chỉ hỗ trợ quỹ đồng bộ đám mây (cần đăng nhập Google).'
            : 'Webhook notifications are only available for cloud-synced workspaces (Google sign-in required).'}
        </div>
      ) : (
        <>
          {revealedSecret && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/90 p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {vi
                      ? `Khóa ký HMAC cho "${revealedSecret.hookName}" (chỉ hiện 1 lần)`
                      : `HMAC Signing Secret for "${revealedSecret.hookName}" (shown once)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRevealedSecret(null)}
                  aria-label={vi ? 'Đóng' : 'Close'}
                  className="text-emerald-700 hover:text-emerald-950 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <code className="flex-1 min-w-0 truncate rounded-lg bg-white border border-emerald-200 px-2.5 py-1.5 text-[11px] font-mono text-slate-800">
                  {revealedSecret.secret}
                </code>
                <button
                  type="button"
                  onClick={async () => {
                    await PlatformBridge.copyText(revealedSecret.secret);
                    setCopiedSecret(true);
                    onToast(vi ? 'Đã chép khóa ký bí mật.' : 'Signing secret copied.');
                  }}
                  className="min-h-[34px] px-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                >
                  {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSecret ? (vi ? 'Đã chép' : 'Copied') : vi ? 'Chép' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {loadError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void refreshHooks()}
                className="font-semibold text-amber-800 hover:underline shrink-0"
              >
                {vi ? 'Thử lại' : 'Retry'}
              </button>
            </div>
          )}

          {formOpen && (
            <form
              onSubmit={handleSubmitForm}
              className="rounded-xl border border-brand/30 bg-sky-50/40 p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900">
                  {editingHook
                    ? vi
                      ? `Sửa kênh · ${channelLabel(editingHook.channel, lang)}`
                      : `Edit · ${channelLabel(editingHook.channel, lang)}`
                    : vi
                      ? 'Thêm kênh Webhook mới'
                      : 'Add Webhook Channel'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingHook(null);
                  }}
                  className="text-slate-500 hover:text-slate-800 p-0.5"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!editingHook && (
                <div className="flex flex-wrap gap-1.5">
                  {WORKSPACE_WEBHOOK_CHANNELS.map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setChannel(ch)}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                        channel === ch
                          ? 'border-brand bg-brand text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {channelLabel(ch, lang)}
                    </button>
                  ))}
                </div>
              )}

              <p className="text-[11px] text-slate-600 leading-relaxed">{channelHint(channel, lang)}</p>

              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    {vi ? 'Tên gợi nhớ' : 'Channel name'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={MAX_WEBHOOK_NAME_LEN}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={vi ? 'VD: Nhóm Cầu Lông, Kênh #quy-team' : 'e.g. Team Finance Chat'}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 focus:border-brand focus:outline-none"
                  />
                </div>

                {channel === 'TELEGRAM' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {vi ? 'Bot Token' : 'Bot Token'}
                        {editingHook && (
                          <span className="font-normal text-slate-400">
                            {' '}
                            ({vi ? 'để trống nếu giữ nguyên' : 'leave blank to keep current'})
                          </span>
                        )}
                      </label>
                      <input
                        type="password"
                        required={!editingHook}
                        value={botToken}
                        onChange={(e) => setBotToken(e.target.value)}
                        placeholder="123456789:AAH..."
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Chat ID
                      </label>
                      <input
                        type="text"
                        required={!editingHook}
                        value={chatId}
                        onChange={(e) => setChatId(e.target.value)}
                        placeholder="-1001987654321"
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:border-brand focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {vi ? 'Topic ID (tùy chọn)' : 'Topic ID (optional)'}
                      </label>
                      <input
                        type="text"
                        value={threadId}
                        onChange={(e) => setThreadId(e.target.value)}
                        placeholder="42"
                        className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:border-brand focus:outline-none"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Webhook URL
                      {editingHook && (
                        <span className="font-normal text-slate-400">
                          {' '}
                          ({vi ? 'để trống nếu giữ nguyên' : 'leave blank to keep current'})
                        </span>
                      )}
                    </label>
                    <input
                      type="url"
                      required={!editingHook}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder={channelPlaceholder(channel)}
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:border-brand focus:outline-none"
                    />
                    {channel === 'GENERIC' && (
                      <div className="mt-2 space-y-2">
                        <span className="block text-[11px] font-semibold text-slate-700">
                          {vi ? 'Định dạng gói JSON' : 'JSON payload format'}
                        </span>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPayloadMode('full')}
                            className={`min-h-[34px] px-2 py-1.5 rounded-lg border text-[11px] font-semibold text-center transition-colors ${
                              payloadMode === 'full'
                                ? 'border-brand bg-white text-brand'
                                : 'border-slate-200 bg-white/70 text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {vi ? 'Đầy đủ' : 'Full JSON'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayloadMode('text_only')}
                            className={`min-h-[34px] px-2 py-1.5 rounded-lg border text-[11px] font-semibold text-center transition-colors ${
                              payloadMode === 'text_only'
                                ? 'border-brand bg-white text-brand'
                                : 'border-slate-200 bg-white/70 text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {vi ? 'Tối giản' : 'Text Only'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPayloadMode('custom_template')}
                            className={`min-h-[34px] px-2 py-1.5 rounded-lg border text-[11px] font-semibold text-center transition-colors ${
                              payloadMode === 'custom_template'
                                ? 'border-brand bg-white text-brand'
                                : 'border-slate-200 bg-white/70 text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {vi ? 'Mẫu tùy chỉnh' : 'Custom'}
                          </button>
                        </div>
                        {payloadMode === 'custom_template' ? (
                          <div className="space-y-1.5">
                            <textarea
                              rows={5}
                              value={customTemplate}
                              onChange={(e) => setCustomTemplate(e.target.value)}
                              placeholder={'{\n  "clientMsgId": "{{uuid}}",\n  "text": "{{text}}"\n}'}
                              className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] font-mono text-slate-900 focus:border-brand focus:outline-none resize-y"
                            />
                            <p className="text-[10px] text-slate-500 leading-relaxed">
                              {vi ? 'Biến hỗ trợ: ' : 'Variables: '}
                              <code>{'{{text}}'}</code>, <code>{'{{message}}'}</code>, <code>{'{{title}}'}</code>,{' '}
                              <code>{'{{uuid}}'}</code>, <code>{'{{delivery_id}}'}</code>, <code>{'{{timestamp}}'}</code>,{' '}
                              <code>{'{{timestamp_ms}}'}</code>, <code>{'{{workspace_name}}'}</code>, <code>{'{{actor_name}}'}</code>
                            </p>
                          </div>
                        ) : (
                          <p className="text-[10px] text-slate-500">
                            {payloadMode === 'text_only'
                              ? vi
                                ? 'Chỉ gửi duy nhất { "text": "..." }.'
                                : 'Sends only { "text": "..." }.'
                              : vi
                                ? 'Gửi JSON FundHub v1 (gồm text, content, message, summary). Nếu chat nội bộ đòi trường riêng, chọn Mẫu tùy chỉnh.'
                                : 'Sends FundHub v1 JSON (text, content, message, summary). Pick Custom for proprietary chat schemas.'}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-0.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={defaultSelected}
                    onChange={(e) => setDefaultSelected(e.target.checked)}
                    className="rounded border-slate-300 text-brand focus:ring-brand"
                  />
                  <span>
                    {vi ? 'Tự tích sẵn khi mở Hộp Chia sẻ' : 'Pre-select in Share Sheet'}
                  </span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setFormOpen(false);
                    setEditingHook(null);
                  }}
                  className="min-h-[36px] px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {vi ? 'Hủy' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[36px] px-3.5 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold disabled:opacity-50"
                >
                  {saving ? '...' : editingHook ? (vi ? 'Lưu thay đổi' : 'Save') : vi ? 'Lưu kênh' : 'Add Channel'}
                </button>
              </div>
            </form>
          )}

          {loading && hooks.length === 0 ? (
            <p className="text-xs text-slate-500">{vi ? 'Đang tải danh sách kênh...' : 'Loading channels...'}</p>
          ) : hooks.length === 0 && !formOpen ? (
            <p className="text-xs text-slate-500">
              {vi
                ? 'Chưa có kênh webhook nào. Thêm tối đa 3 kênh để gửi báo cáo và nhắc đóng quỹ trong 1 chạm.'
                : 'No webhook channels configured yet. Add up to 3 channels for 1-tap reports and reminders.'}
            </p>
          ) : (
            <div className="space-y-2">
              {hooks.map((hook) => {
                const isBusy = busyId === hook.id;
                const warnFailures = hook.consecutive_failures >= WEBHOOK_WARN_FAILURES;
                const testError = lastTestErrorByHook[hook.id];
                return (
                  <div
                    key={hook.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center flex-wrap gap-1.5">
                          <span className="text-xs font-bold text-slate-900 truncate">{hook.name}</span>
                          <span className="px-1.5 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-semibold text-slate-700">
                            {channelLabel(hook.channel, lang)}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${
                              hook.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {hook.status === 'ACTIVE'
                              ? vi
                                ? 'Đang bật'
                                : 'Active'
                              : vi
                                ? 'Tạm dừng'
                                : 'Paused'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          {hook.target_preview}
                        </p>
                        {hook.last_delivered_at && (
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {vi ? 'Gửi gần nhất: ' : 'Last sent: '}
                            {formatShortTimestamp(hook.last_delivered_at)}
                          </p>
                        )}
                      </div>
                    </div>

                    {(warnFailures || hook.last_error) && (
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {vi
                            ? `Lỗi gần nhất: ${hook.last_error || 'Không kết nối được'} (${hook.consecutive_failures} lần liên tiếp)`
                            : `Last error: ${hook.last_error || 'Failed'} (${hook.consecutive_failures} consecutive)`}
                        </span>
                      </div>
                    )}

                    {testError && testError.detail && (
                      <div className="rounded-lg border border-rose-200 bg-rose-50/90 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-rose-900">
                            {vi ? `Phản hồi chi tiết (${testError.code}):` : `Server response (${testError.code}):`}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await PlatformBridge.copyText(`${testError.code}: ${testError.detail}`);
                              onToast(vi ? 'Đã chép nội dung lỗi.' : 'Error detail copied.');
                            }}
                            className="text-[11px] font-semibold text-rose-700 hover:underline inline-flex items-center gap-1 shrink-0"
                          >
                            <Copy className="w-3 h-3" />
                            <span>{vi ? 'Chép lỗi' : 'Copy'}</span>
                          </button>
                        </div>
                        <p className="text-[11px] font-mono text-rose-950 break-all leading-relaxed select-text">
                          {testError.detail}
                        </p>
                      </div>
                    )}

                    {!isArchived && (
                      <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleTestHook(hook)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-brand/30 bg-white hover:bg-sky-50 text-brand text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Send className="w-3 h-3" />
                          <span>{vi ? 'Gửi thử' : 'Test'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleStatus(hook)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          {hook.status === 'ACTIVE' ? (
                            <>
                              <Pause className="w-3 h-3" />
                              <span>{vi ? 'Tạm dừng' : 'Pause'}</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-3 h-3" />
                              <span>{vi ? 'Bật lại' : 'Resume'}</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditForm(hook)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>{vi ? 'Sửa' : 'Edit'}</span>
                        </button>
                        {hook.channel === 'GENERIC' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRotateSecret(hook)}
                            className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <KeyRound className="w-3 h-3" />
                            <span>{vi ? 'Xoay khóa' : 'Rotate Key'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteHook(hook)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 ml-auto disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{vi ? 'Xóa' : 'Delete'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {hooks.length > 0 && (
            <div className="pt-1 border-t border-slate-100">
              <button
                type="button"
                onClick={handleToggleHistory}
                className="w-full min-h-[34px] flex items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <span className="inline-flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5" />
                  <span>{vi ? 'Lịch sử gửi gần đây' : 'Recent deliveries'}</span>
                </span>
                {historyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {historyOpen && (
                <div className="mt-2 space-y-1.5">
                  {loadingHistory ? (
                    <p className="text-[11px] text-slate-500">{vi ? 'Đang tải...' : 'Loading...'}</p>
                  ) : deliveries.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      {vi ? 'Chưa có lượt gửi webhook nào.' : 'No deliveries yet.'}
                    </p>
                  ) : (
                    deliveries.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between gap-2 text-[11px] rounded-lg border border-slate-100 bg-slate-50/80 px-2.5 py-1.5"
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-slate-800">{d.hook_name}</span>
                          <span className="text-slate-500">
                            {' · '}
                            {d.scenario === 'reminder'
                              ? vi
                                ? 'Nhắc đóng quỹ'
                                : 'Reminder'
                              : d.scenario === 'test'
                                ? vi
                                  ? 'Gửi thử'
                                  : 'Test'
                                : vi
                                  ? 'Tổng kết'
                                  : 'Summary'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`font-semibold ${
                              d.outcome === 'DELIVERED' ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {d.outcome === 'DELIVERED'
                              ? `${d.http_status ?? 200} (${d.latency_ms}ms)`
                              : d.error_code || 'ERR'}
                          </span>
                          <span className="text-slate-400">{formatShortTimestamp(d.created_at)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
