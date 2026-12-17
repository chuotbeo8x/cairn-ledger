import { pickQrAccount } from '../core/qrAccount.ts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock.ts';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import {
  getBottomSheetOverlayStyle,
  getBottomSheetPanelMaxHeight,
  useVisualViewport,
} from '../hooks/useVisualViewport.ts';
import {
  BellRing,
  Check,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Link2,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  UserRound,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import {
  ContributionRequest,
  Cycle,
  Lang,
  LedgerTransaction,
  PaymentAccount,
  PublicTransferSummary,
  SettlementItem,
  SYSTEM_POOL_ID,
  Workspace,
  WorkspaceMember,
} from '../types/ledger.ts';
import {
  computeCycleMetrics,
  computeSettlementPlan,
  computeUnpaidContributionSummary,
  formatCurrency,
  getMemberAmountDue,
  maskMemberName,
} from '../core/ledgerMath.ts';
import { renderSettlementCardPng } from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  buildGroupReportMessage,
  buildPersonalMemberMessage,
  buildPublicShareUrl,
  buildReminderMessage,
  ShareMemberItem,
} from '../core/shareTemplates.ts';
import {
  containsSecretClaimLink,
  isWorkspaceWebhookEligible,
  MAX_WEBHOOK_MESSAGE_LEN,
  type WorkspaceWebhookSummary,
} from '../core/webhookTypes.ts';
import { publishPublicCycleProjection } from '../services/ledger/offlineAndSharingService.ts';
import { sharingErrorText } from '../services/ledger/sharingLockError.ts';
import {
  listWorkspaceWebhooks,
  sendWorkspaceWebhook,
  webhookErrorMessage,
} from '../services/webhookService.ts';
import { confirmPublicPrivacyChange } from '../core/publicPrivacy.ts';
import { AppSelect, AppSelectOption } from './AppSelect.tsx';
import { askConfirm } from './ConfirmHost.tsx';

export type ShareScenario = 'summary' | 'reminder' | 'member';
type ShareFormatTab = 'message' | 'image' | 'link';

export interface ShareSheetModalProps {
  open: boolean;
  onClose: () => void;
  workspace: Workspace;
  cycle: Cycle | undefined;
  cycles?: Cycle[];
  actorMember?: WorkspaceMember;
  members: WorkspaceMember[];
  accounts: PaymentAccount[];
  transactions: LedgerTransaction[];
  contributionRequests: ContributionRequest[];
  settlementItems: SettlementItem[];
  lang: Lang;
  initialScenario?: ShareScenario;
  initialMemberId?: string;
  isLocalMode?: boolean;
  onRequestGoogleSignIn?: () => void;
  onOpenPublicRoute: (publicToken: string, claimToken?: string, memberId?: string) => void;
  onToast: (msg: string) => void;
}

export const ShareSheetModal: React.FC<ShareSheetModalProps> = ({
  open,
  onClose,
  workspace,
  cycle,
  cycles,
  actorMember,
  members,
  accounts,
  transactions,
  contributionRequests,
  settlementItems,
  lang,
  initialScenario = 'summary',
  initialMemberId,
  isLocalMode = false,
  onRequestGoogleSignIn,
  onOpenPublicRoute,
  onToast,
}) => {
  const canPublishPublic =
    !isLocalMode && (actorMember?.base_role === 'OWNER' || actorMember?.base_role === 'ADMIN');
  const canUseWebhooks =
    canPublishPublic && !workspace.archived && isWorkspaceWebhookEligible(workspace.mode);
  const [scenario, setScenario] = useState<ShareScenario>(initialScenario);
  useBodyScrollLock(open);
  useEscapeKey(open, onClose);
  const vp = useVisualViewport(open);
  const [formatTab, setFormatTab] = useState<ShareFormatTab>('message');
  const [selectedMemberId, setSelectedMemberId] = useState<string>(initialMemberId || '');
  const [privacyMasked, setPrivacyMasked] = useState<boolean>(Boolean(cycle?.privacy_masked));
  const [includeQr, setIncludeQr] = useState<boolean>(true);
  const [customMessage, setCustomMessage] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncedAt, setSyncedAt] = useState<string>('');
  const [syncError, setSyncError] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [pngBlob, setPngBlob] = useState<Blob | null>(null);
  const [pngPreviewUrl, setPngPreviewUrl] = useState<string>('');
  const [renderingPng, setRenderingPng] = useState<boolean>(false);
  const [activeWebhooks, setActiveWebhooks] = useState<WorkspaceWebhookSummary[]>([]);
  const [selectedHookIds, setSelectedHookIds] = useState<string[]>([]);
  const [loadingWebhooks, setLoadingWebhooks] = useState<boolean>(false);
  const [sendingWebhook, setSendingWebhook] = useState<boolean>(false);
  const [webhooksUnavailable, setWebhooksUnavailable] = useState<boolean>(false);
  const persistPrivacyRef = useRef<boolean>(false);

  // Sync props when modal opens
  useEffect(() => {
    if (!open) return;
    persistPrivacyRef.current = false;
    setScenario(initialScenario);
    setFormatTab('message');
    setCustomMessage(null);
    setSyncError('');
    setSyncedAt('');
    setPrivacyMasked(Boolean(cycle?.privacy_masked));
    if (initialMemberId) {
      setSelectedMemberId(initialMemberId);
    }
  }, [open, initialScenario, initialMemberId, cycle?.privacy_masked]);

  useEffect(() => {
    if (!open || !canUseWebhooks) {
      setActiveWebhooks([]);
      setSelectedHookIds([]);
      setWebhooksUnavailable(false);
      return;
    }
    let cancelled = false;
    setLoadingWebhooks(true);
    setWebhooksUnavailable(false);
    listWorkspaceWebhooks(workspace.id)
      .then((list) => {
        if (cancelled) return;
        const active = list.filter((h) => h.status === 'ACTIVE');
        setActiveWebhooks(active);
        const defaults = active.filter((h) => h.default_selected).map((h) => h.id);
        setSelectedHookIds(defaults.length > 0 ? defaults : active.map((h) => h.id));
      })
      .catch(() => {
        if (cancelled) return;
        setActiveWebhooks([]);
        setSelectedHookIds([]);
        setWebhooksUnavailable(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingWebhooks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, canUseWebhooks, workspace.id]);

  const metrics = useMemo(
    () => computeCycleMetrics(cycle, members, transactions),
    [cycle, members, transactions],
  );

  const bankAcc = useMemo(
    () => pickQrAccount(accounts),
    [accounts],
  );

  const contribDueMap = useMemo(
    () => computeUnpaidContributionSummary({ cycle, members, contributionRequests }),
    [cycle, members, contributionRequests],
  );

  const cycleNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cycles || []) {
      map.set(c.id, c.name);
    }
    if (cycle && !map.has(cycle.id)) {
      map.set(cycle.id, cycle.name);
    }
    return map;
  }, [cycles, cycle]);

  const memberItems: ShareMemberItem[] = useMemo(() => {
    const map = new Map(members.map((m) => [m.id, m]));
    return metrics.member_positions.map((pos) => {
      const m = map.get(pos.member_id);
      const contribInfo = contribDueMap.get(pos.member_id);
      const unpaidContributionItems =
        contribInfo && contribInfo.items.length > 0
          ? contribInfo.items.map((item) => ({
              title: item.title,
              remaining_amount: item.remainingAmount,
              reference_code: item.referenceCode,
              ...(item.carriedFromCycleId
                ? {
                    carried_from_cycle_name:
                      cycleNameById.get(item.carriedFromCycleId) ||
                      (lang === 'vi' ? 'kỳ trước' : 'previous cycle'),
                  }
                : {}),
            }))
          : undefined;
      return {
        member_id: pos.member_id,
        display_name: privacyMasked ? maskMemberName(pos.display_name) : pos.display_name,
        contributions_paid: pos.contributions_paid,
        p2p_paid: pos.p2p_expenses_paid,
        expense_shares: pos.expense_shares,
        net_position: pos.net_position,
        unpaid_contribution_due: contribInfo?.unpaidAmount || 0,
        ...(unpaidContributionItems ? { unpaid_contribution_items: unpaidContributionItems } : {}),
        reference_code:
          contribInfo?.referenceCode || `${cycle?.code || 'QUY'} ${pos.member_id.slice(-4).toUpperCase()}`,
        claim_token: m?.claim_token || '',
        member_kind: pos.member_kind,
      };
    });
  }, [metrics.member_positions, members, contribDueMap, cycleNameById, lang, cycle, privacyMasked]);

  const rawMemberNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) map.set(m.id, m.display_name);
    return map;
  }, [members]);

  // Default selected member when entering 'member' scenario
  useEffect(() => {
    if (!open) return;
    if (selectedMemberId && memberItems.some((m) => m.member_id === selectedMemberId)) return;
    const firstDebtor = memberItems.find(
      (m) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due) > 0,
    );
    setSelectedMemberId(firstDebtor?.member_id || memberItems[0]?.member_id || '');
  }, [open, selectedMemberId, memberItems]);

  const selectedMember = useMemo(
    () => memberItems.find((m) => m.member_id === selectedMemberId) || memberItems[0],
    [memberItems, selectedMemberId],
  );

  const baseCurrency = workspace.base_currency;

  const formatMemberNetLabel = useCallback(
    (netPosition: number, unpaidDue = 0) => {
      const due = getMemberAmountDue(netPosition, unpaidDue);
      if (due > 0) {
        return `${lang === 'vi' ? 'Đóng' : 'Due'} ${formatCurrency(due, baseCurrency, false, { bypassPrivacy: true })}`;
      }
      if (netPosition > 0) {
        return formatCurrency(netPosition, baseCurrency, true, { bypassPrivacy: true });
      }
      return lang === 'vi' ? 'Đã đủ' : 'Settled';
    },
    [baseCurrency, lang],
  );

  const memberOptions: AppSelectOption[] = useMemo(
    () =>
      memberItems.map((m) => ({
        value: m.member_id,
        label: m.display_name,
        hint: formatMemberNetLabel(m.net_position, m.unpaid_contribution_due),
      })),
    [memberItems, formatMemberNetLabel],
  );

  const debtorsCount = useMemo(
    () => memberItems.filter((m) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due) > 0).length,
    [memberItems],
  );

  const transfers: PublicTransferSummary[] = useMemo(() => {
    if (!cycle) return [];
    const formatName = (id: string) => {
      if (id === SYSTEM_POOL_ID) return lang === 'vi' ? 'Quỹ chung' : 'Shared Pool';
      const raw = rawMemberNameMap.get(id) || 'Thành viên';
      return privacyMasked ? maskMemberName(raw) : raw;
    };
    const cycleSetts =
      cycle.status !== 'OPEN'
        ? settlementItems.filter((s) => s.cycle_id === cycle.id)
        : [];
    if (cycleSetts.length > 0) {
      return cycleSetts.map((s) => ({
        from_member_id: s.from_member_id,
        to_member_id: s.to_member_id,
        from_name: formatName(s.from_member_id),
        to_name: formatName(s.to_member_id),
        amount: s.amount,
        status: s.status,
      }));
    }
    const plan = computeSettlementPlan({
      positions: metrics.member_positions,
      poolBalance: metrics.pool_balance,
      algorithm: cycle.settlement_mode === 'P2P_ONLY' ? 'P2P_MIN_TRANSFERS' : 'POOL_SETTLEMENT',
      billingMode: 'SEPARATE',
    });
    return plan.map((tr) => ({
      from_member_id: tr.from_member_id,
      to_member_id: tr.to_member_id,
      from_name: formatName(tr.from_member_id),
      to_name: formatName(tr.to_member_id),
      amount: tr.amount,
      status: 'PENDING',
    }));
  }, [cycle, settlementItems, metrics, rawMemberNameMap, privacyMasked, lang]);

  // Auto-publish public projection whenever modal opens or privacy mask changes (Admins only)
  const syncPublicSnapshot = useCallback(
    async (maskedValue: boolean, silent = false, persistCyclePrivacy = true) => {
      if (!cycle || !canPublishPublic) return;
      setSyncing(true);
      setSyncError('');
      try {
        await publishPublicCycleProjection({
          workspace,
          cycle,
          members,
          accounts,
          transactions,
          contributionRequests,
          settlementItems,
          privacyMasked: maskedValue,
          persistCyclePrivacy,
        });
        const now = new Date();
        setSyncedAt(
          `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
        );
        if (!silent) {
          onToast(lang === 'vi' ? 'Đã đồng bộ dữ liệu chia sẻ mới nhất.' : 'Share page synced.');
        }
      } catch (err) {
        setSyncError(sharingErrorText(err, lang, 'Không thể đồng bộ trang chia sẻ.'));
      } finally {
        setSyncing(false);
      }
    },
    [
      cycle,
      canPublishPublic,
      workspace,
      members,
      accounts,
      transactions,
      contributionRequests,
      settlementItems,
      lang,
      onToast,
    ],
  );

  const activeCycleId = cycle?.id;
  const syncPublicSnapshotRef = useRef(syncPublicSnapshot);
  useEffect(() => {
    syncPublicSnapshotRef.current = syncPublicSnapshot;
  });

  useEffect(() => {
    if (!open || !activeCycleId || !canPublishPublic) return;
    const shouldPersist = persistPrivacyRef.current;
    persistPrivacyRef.current = false;
    void syncPublicSnapshotRef.current(privacyMasked, true, shouldPersist);
  }, [open, activeCycleId, privacyMasked, canPublishPublic]);

  const activeShareUrl = useMemo(() => {
    if (isLocalMode || !cycle) return '';
    if (scenario === 'member' && selectedMember) {
      return buildPublicShareUrl({
        publicToken: cycle.public_token,
        claimToken: selectedMember.claim_token || undefined,
        memberId: selectedMember.claim_token ? undefined : selectedMember.member_id,
      });
    }
    return buildPublicShareUrl({ publicToken: cycle.public_token });
  }, [isLocalMode, cycle, scenario, selectedMember]);

  const maskedBankHolder = useMemo(() => {
    const raw = (bankAcc?.account_holder || '').trim();
    if (!raw) return '';
    return privacyMasked ? maskMemberName(raw) : raw;
  }, [bankAcc?.account_holder, privacyMasked]);

  const bankInfo = useMemo(
    () =>
      bankAcc?.account_number
        ? {
            bankName: bankAcc.bank_name || bankAcc.name,
            accountNumber: bankAcc.account_number,
            accountHolder: maskedBankHolder,
          }
        : undefined,
    [bankAcc, maskedBankHolder],
  );

  const generatedMessage = useMemo(() => {
    if (!cycle) return '';
    if (scenario === 'reminder') {
      return buildReminderMessage({
        workspaceName: workspace.name,
        cycleName: cycle.name,
        cycleStatus: cycle.status,
        currency: workspace.base_currency,
        members: memberItems,
        bank: bankInfo,
        publicUrl: activeShareUrl,
        lang,
      });
    }
    if (scenario === 'member' && selectedMember) {
      return buildPersonalMemberMessage({
        workspaceName: workspace.name,
        cycleName: cycle.name,
        cycleStatus: cycle.status,
        currency: workspace.base_currency,
        member: selectedMember,
        bank: bankInfo,
        personalUrl: activeShareUrl,
        lang,
      });
    }
    return buildGroupReportMessage({
      workspaceName: workspace.name,
      cycleName: cycle.name,
      cycleCode: cycle.code,
      cycleStatus: cycle.status,
      currency: workspace.base_currency,
      poolBalance: metrics.pool_balance,
      totalContributions: metrics.total_contributions,
      totalExpenses: metrics.total_expenses,
      members: memberItems,
      transfers,
      bank: bankInfo,
      publicUrl: activeShareUrl,
      lang,
    });
  }, [
    cycle,
    scenario,
    workspace,
    memberItems,
    selectedMember,
    bankInfo,
    activeShareUrl,
    metrics,
    transfers,
    lang,
  ]);

  // Reset custom edits whenever scenario/member/privacy changes
  useEffect(() => {
    setCustomMessage(null);
  }, [scenario, selectedMemberId, privacyMasked]);

  const activeMessage = customMessage ?? generatedMessage;

  // Render live PNG preview when Image tab is open
  useEffect(() => {
    if (!open || formatTab !== 'image' || !cycle) return;
    let cancelled = false;
    let createdUrl = '';
    setRenderingPng(true);

    const pngMembers =
      scenario === 'reminder'
        ? memberItems
            .map((m) => ({
              name: m.display_name,
              due: getMemberAmountDue(m.net_position, m.unpaid_contribution_due),
            }))
            .filter((m) => m.due > 0)
            .map((m) => ({ name: m.name, net: -m.due }))
        : scenario === 'member' && selectedMember
          ? (() => {
              const due = getMemberAmountDue(
                selectedMember.net_position,
                selectedMember.unpaid_contribution_due,
              );
              return [
                {
                  name: selectedMember.display_name,
                  net: due > 0 ? -due : selectedMember.net_position,
                },
              ];
            })()
          : memberItems.map((m) => {
              const due = getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
              return { name: m.display_name, net: due > 0 ? -due : m.net_position };
            });

    const pngTransfers =
      scenario === 'summary'
        ? transfers.map((tr) => ({ from: tr.from_name, to: tr.to_name, amount: tr.amount }))
        : [];

    const selectedDue = selectedMember
      ? getMemberAmountDue(selectedMember.net_position, selectedMember.unpaid_contribution_due)
      : 0;
    const qrAmount = scenario === 'member' && selectedDue > 0 ? selectedDue : undefined;
    const qrPurpose =
      scenario === 'member' && selectedMember
        ? selectedMember.reference_code
        : `${cycle.code} NOP QUY`;

    const headerSubtitle =
      scenario === 'reminder'
        ? 'FUNDHUB · NHẮC ĐÓNG QUỸ NHANH'
        : scenario === 'member' && selectedMember
          ? `FUNDHUB · CHI TIẾT PHẦN CỦA ${selectedMember.display_name.toUpperCase()}`
          : 'FUNDHUB · BÁO CÁO TỔNG KẾT QUỸ';

    const sectionTitle =
      scenario === 'reminder'
        ? 'Danh sách thành viên cần đóng thêm'
        : scenario === 'member'
          ? 'Tình trạng đóng góp của bạn'
          : 'Tình trạng đóng góp từng thành viên';

    renderSettlementCardPng({
      workspaceName: workspace.name,
      cycleName: cycle.name,
      cycleCode: cycle.code,
      cycleStatus: cycle.status,
      currency: workspace.base_currency,
      poolBalance: metrics.pool_balance,
      totalContributions: metrics.total_contributions,
      totalExpenses: metrics.total_expenses,
      headerSubtitle,
      sectionTitle,
      members: pngMembers,
      transfers: pngTransfers,
      vietQr:
        includeQr && bankAcc?.account_number
          ? {
              bankBin: bankAcc.bank_bin,
              bankName: bankAcc.bank_name || bankAcc.name,
              accountNumber: bankAcc.account_number,
              accountHolder: maskedBankHolder,
              amount: qrAmount,
              purpose: qrPurpose,
            }
          : undefined,
    })
      .then((blob) => {
        if (cancelled) return;
        setPngBlob(blob);
        createdUrl = URL.createObjectURL(blob);
        setPngPreviewUrl(createdUrl);
      })
      .finally(() => {
        if (!cancelled) setRenderingPng(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [
    open,
    formatTab,
    cycle,
    scenario,
    memberItems,
    selectedMember,
    transfers,
    includeQr,
    bankAcc,
    maskedBankHolder,
    workspace,
    metrics,
  ]);

  if (!open || !cycle) return null;

  const markCopied = (key: string, toastMsg: string) => {
    setCopiedKey(key);
    onToast(toastMsg);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 2000);
  };

  const handleCopyMessage = async () => {
    await PlatformBridge.copyText(activeMessage);
    markCopied(
      'msg',
      lang === 'vi' ? 'Đã chép tin nhắn! Bạn chỉ cần dán vào Zalo hoặc Messenger.' : 'Message copied!',
    );
  };

  const handleNativeShareMessage = async () => {
    await PlatformBridge.shareContent({
      title: `${workspace.name} · ${cycle.name}`,
      text: activeMessage,
      url: activeShareUrl,
    });
    markCopied('share-msg', lang === 'vi' ? 'Đã sẵn sàng chia sẻ.' : 'Ready to share.');
  };

  const toggleWebhookSelection = (hookId: string) => {
    setSelectedHookIds((prev) =>
      prev.includes(hookId) ? prev.filter((id) => id !== hookId) : [...prev, hookId],
    );
  };

  const handleSendWebhook = async () => {
    if (!canUseWebhooks || (scenario !== 'summary' && scenario !== 'reminder')) return;
    const trimmed = activeMessage.trim();
    if (!trimmed) {
      onToast(lang === 'vi' ? 'Nội dung tin nhắn đang trống.' : 'Message is empty.');
      return;
    }
    if (trimmed.length > MAX_WEBHOOK_MESSAGE_LEN) {
      onToast(
        lang === 'vi'
          ? `Tin nhắn vượt quá ${MAX_WEBHOOK_MESSAGE_LEN} ký tự cho phép gửi qua Webhook.`
          : `Message exceeds ${MAX_WEBHOOK_MESSAGE_LEN} characters.`,
      );
      return;
    }
    if (containsSecretClaimLink(trimmed)) {
      onToast(
        lang === 'vi'
          ? 'Không thể gửi nội dung chứa đường dẫn nhận tài khoản cá nhân (#m=...) vào kênh nhóm.'
          : 'Cannot send personal account-claim links (#m=...) to a group webhook.',
      );
      return;
    }
    const chosenHooks = activeWebhooks.filter((h) => selectedHookIds.includes(h.id));
    if (chosenHooks.length === 0) {
      onToast(lang === 'vi' ? 'Hãy chọn ít nhất 1 kênh webhook.' : 'Select at least 1 webhook channel.');
      return;
    }

    const namesList = chosenHooks.map((h) => h.name).join(', ');
    const confirmed = await askConfirm({
      message:
        lang === 'vi'
          ? `Gửi tin nhắn này qua Webhook tới ${chosenHooks.length} kênh (${namesList})?`
          : `Send this message via Webhook to ${chosenHooks.length} channel(s) (${namesList})?`,
      lang,
      confirmLabel: lang === 'vi' ? 'Gửi ngay' : 'Send Now',
    });
    if (!confirmed) return;

    setSendingWebhook(true);
    try {
      const res = await sendWorkspaceWebhook({
        workspaceId: workspace.id,
        hookIds: chosenHooks.map((h) => h.id),
        scenario,
        message: trimmed,
        actorName: actorMember?.display_name,
        summary: {
          cycle_id: cycle.id,
          cycle_name: cycle.name,
          cycle_code: cycle.code,
          cycle_status: cycle.status,
          currency: workspace.base_currency,
          pool_balance: metrics.pool_balance,
          total_contributions: metrics.total_contributions,
          total_expenses: metrics.total_expenses,
          debtors_count: debtorsCount,
          ...(activeShareUrl.startsWith('https://') ? { public_url: activeShareUrl } : {}),
        },
      });

      if (res.failed === 0) {
        onToast(
          lang === 'vi'
            ? `Đã gửi qua Webhook tới ${res.delivered}/${res.results.length} kênh.`
            : `Sent via Webhook to ${res.delivered}/${res.results.length} channel(s).`,
        );
      } else {
        const failedDetail = res.results
          .filter((r) => r.outcome === 'FAILED')
          .map((r) => `${r.hook_name}: ${r.error_code || 'ERR'}${r.error_detail ? ` (${r.error_detail})` : ''}`)
          .join('; ');
        onToast(
          lang === 'vi'
            ? `Gửi thành công ${res.delivered}/${res.results.length} kênh (${failedDetail}).`
            : `Delivered ${res.delivered}/${res.results.length} (${failedDetail}).`,
        );
      }
    } catch (err) {
      onToast(webhookErrorMessage(err, lang));
    } finally {
      setSendingWebhook(false);
    }
  };

  const handleSharePng = async () => {
    if (!pngBlob) return;
    const suffix =
      scenario === 'reminder'
        ? 'NhacDongQuy'
        : scenario === 'member' && selectedMember
          ? selectedMember.member_id.slice(-4)
          : 'TongKet';
    await PlatformBridge.shareContent({
      title: `${workspace.name} · ${cycle.name}`,
      text: activeMessage,
      url: activeShareUrl,
      fileBlob: pngBlob,
      filename: `FundHub_${cycle.code}_${suffix}.png`,
    });
    onToast(lang === 'vi' ? 'Đã chuẩn bị ảnh báo cáo để chia sẻ.' : 'Summary card ready to share.');
  };

  const handleDownloadPng = () => {
    if (!pngBlob) return;
    const suffix =
      scenario === 'reminder'
        ? 'NhacDongQuy'
        : scenario === 'member' && selectedMember
          ? selectedMember.member_id.slice(-4)
          : 'TongKet';
    PlatformBridge.triggerBlobDownload(pngBlob, `FundHub_${cycle.code}_${suffix}.png`);
    markCopied('dl-png', lang === 'vi' ? 'Đã tải ảnh tổng kết PNG về máy.' : 'Downloaded summary PNG.');
  };

  const handleCopyLink = async () => {
    await PlatformBridge.copyText(activeShareUrl);
    markCopied(
      'link',
      lang === 'vi'
        ? 'Đã chép đường dẫn chia sẻ mới nhất.'
        : 'Copied latest share link.',
    );
  };

  const handlePreviewPublic = () => {
    onClose();
    if (scenario === 'member' && selectedMember) {
      onOpenPublicRoute(
        cycle.public_token,
        selectedMember.claim_token || undefined,
        selectedMember.claim_token ? undefined : selectedMember.member_id,
      );
    } else {
      onOpenPublicRoute(cycle.public_token);
    }
  };

  const sheetMaxHeight = getBottomSheetPanelMaxHeight(vp, 16);

  return (
    <div
      style={getBottomSheetOverlayStyle(vp)}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-end sm:items-center justify-center sm:p-4 animate-fade-in"
    >
      <div
        style={sheetMaxHeight ? { maxHeight: sheetMaxHeight } : undefined}
        className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200 shadow-2xl max-h-[92dvh] flex flex-col overflow-hidden"
      >
        {/* Mobile grab handle */}
        <div className="pt-2.5 pb-0.5 sm:hidden shrink-0">
          <div className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto" />
        </div>

        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              {lang === 'vi' ? 'Chia sẻ & Thu quỹ' : 'Share & Collect'}
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-600 mt-0.5 flex-wrap">
              <span className="truncate font-medium">{workspace.name}</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="truncate">{cycle.name}</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              {isLocalMode ? (
                <span className="text-slate-500 font-medium">
                  {lang === 'vi' ? 'Lưu trên máy' : 'Local device'}
                </span>
              ) : !canPublishPublic ? (
                <span className="text-slate-500 font-medium">
                  {lang === 'vi' ? 'Chỉ chia sẻ (xem)' : 'Share view'}
                </span>
              ) : syncing ? (
                <span className="text-brand font-semibold">
                  {lang === 'vi' ? 'Đang cập nhật...' : 'Syncing...'}
                </span>
              ) : syncError ? (
                <button
                  type="button"
                  onClick={() => void syncPublicSnapshot(privacyMasked, false, true)}
                  className="text-red-600 font-semibold hover:underline"
                >
                  {lang === 'vi' ? 'Thử đồng bộ lại' : 'Retry sync'}
                </button>
              ) : syncedAt ? (
                <span className="text-emerald-700 font-semibold">
                  {lang === 'vi' ? `Đã cập nhật ${syncedAt}` : `Synced ${syncedAt}`}
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canPublishPublic && (
              <button
                type="button"
                onClick={() => void syncPublicSnapshot(privacyMasked, false, true)}
                disabled={syncing}
                title={lang === 'vi' ? 'Cập nhật lại dữ liệu trang chia sẻ' : 'Refresh public data'}
                className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 space-y-4">
          {syncError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-start justify-between gap-3"
            >
              <span className="leading-relaxed">{syncError}</span>
              <button
                type="button"
                onClick={() => void syncPublicSnapshot(privacyMasked, false, true)}
                disabled={syncing}
                className="font-semibold text-red-700 hover:underline shrink-0"
              >
                {lang === 'vi' ? 'Thử lại' : 'Retry'}
              </button>
            </div>
          )}
          {/* Step 1: Scenario Picker */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                <span className="sm:hidden">{lang === 'vi' ? '1. Mục đích' : '1. Purpose'}</span>
                <span className="hidden sm:inline">{lang === 'vi' ? '1. Chọn mục đích chia sẻ' : '1. Choose what to share'}</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  const nextMasked = !privacyMasked;
                  if (canPublishPublic && !(await confirmPublicPrivacyChange(nextMasked, lang))) return;
                  persistPrivacyRef.current = canPublishPublic;
                  setPrivacyMasked(nextMasked);
                }}
                className={`min-h-[36px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  privacyMasked
                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {privacyMasked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{lang === 'vi' ? (privacyMasked ? 'Đang ẩn tên' : 'Hiện đầy đủ tên') : privacyMasked ? 'Names masked' : 'Full names'}</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => setScenario('summary')}
                className={`min-h-[54px] px-2 sm:px-3 py-2 rounded-xl border text-left transition-all flex flex-col justify-center gap-0.5 min-w-0 ${
                  scenario === 'summary'
                    ? 'border-brand bg-sky-50/90 text-brand shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="inline-flex items-center gap-1 sm:gap-1.5 text-xs font-semibold min-w-0">
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden truncate">{lang === 'vi' ? 'Tổng kết' : 'Summary'}</span>
                  <span className="hidden sm:inline truncate">{lang === 'vi' ? 'Tổng kết quỹ' : 'Full Summary'}</span>
                </span>
                <span className="text-[11px] text-slate-600 truncate">
                  <span className="sm:hidden">{lang === 'vi' ? 'Nhóm chung' : 'Group'}</span>
                  <span className="hidden sm:inline">{lang === 'vi' ? 'Gửi vào nhóm chung' : 'For group chat'}</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScenario('reminder')}
                className={`min-h-[54px] px-2 sm:px-3 py-2 rounded-xl border text-left transition-all flex flex-col justify-center gap-0.5 min-w-0 ${
                  scenario === 'reminder'
                    ? 'border-brand bg-sky-50/90 text-brand shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="inline-flex items-center gap-1 sm:gap-1.5 text-xs font-semibold min-w-0">
                  <BellRing className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden truncate">{lang === 'vi' ? 'Nhắc nộp' : 'Remind'}</span>
                  <span className="hidden sm:inline truncate">{lang === 'vi' ? 'Nhắc đóng quỹ' : 'Reminder'}</span>
                </span>
                <span className="text-[11px] text-slate-600 truncate">
                  {debtorsCount > 0 ? (
                    lang === 'vi' ? (
                      <>
                        <span className="sm:hidden">{debtorsCount} thiếu</span>
                        <span className="hidden sm:inline">{debtorsCount} người chưa xong</span>
                      </>
                    ) : (
                      `${debtorsCount} unpaid`
                    )
                  ) : lang === 'vi' ? (
                    <>
                      <span className="sm:hidden">Đã đủ</span>
                      <span className="hidden sm:inline">Cả nhóm đã đủ</span>
                    </>
                  ) : (
                    'All settled'
                  )}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setScenario('member')}
                className={`min-h-[54px] px-2 sm:px-3 py-2 rounded-xl border text-left transition-all flex flex-col justify-center gap-0.5 min-w-0 ${
                  scenario === 'member'
                    ? 'border-brand bg-sky-50/90 text-brand shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="inline-flex items-center gap-1 sm:gap-1.5 text-xs font-semibold min-w-0">
                  <UserRound className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{lang === 'vi' ? 'Gửi riêng' : '1-on-1'}</span>
                </span>
                <span className="text-[11px] text-slate-600 truncate">
                  <span className="sm:hidden">{lang === 'vi' ? 'Kèm VietQR' : 'With QR'}</span>
                  <span className="hidden sm:inline">{lang === 'vi' ? 'Kèm QR đúng số tiền' : 'Pre-filled QR'}</span>
                </span>
              </button>
            </div>
          </div>

          {/* Member Picker when in 1-on-1 mode */}
          {scenario === 'member' && memberItems.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-700">
                  {lang === 'vi' ? 'Chọn thành viên muốn gửi' : 'Select recipient'}
                </label>
                {selectedMember && (
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tabular-nums ${
                      selectedMember.net_position < 0
                        ? 'bg-rose-50 text-rose-700 border border-rose-200/80'
                        : selectedMember.net_position > 0
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                          : 'bg-slate-100 text-slate-600 border border-slate-200/80'
                    }`}
                  >
                    {formatMemberNetLabel(selectedMember.net_position)}
                  </span>
                )}
              </div>
              <AppSelect
                value={selectedMember?.member_id || ''}
                onChange={setSelectedMemberId}
                searchable
                searchPlaceholder={lang === 'vi' ? 'Tìm nhanh thành viên...' : 'Search member...'}
                ariaLabel={lang === 'vi' ? 'Chọn thành viên muốn gửi' : 'Select recipient'}
                leadingIcon={<UserRound className="w-3.5 h-3.5 text-brand" />}
                className="w-full"
                options={memberOptions}
              />
            </div>
          )}

          {/* Step 2: Format Switcher */}
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
              <button
                type="button"
                onClick={() => setFormatTab('message')}
                className={`min-h-[40px] px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all whitespace-nowrap min-w-0 ${
                  formatTab === 'message'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">{lang === 'vi' ? 'Tin nhắn' : 'Text'}</span>
                <span className="hidden sm:inline">{lang === 'vi' ? 'Tin nhắn Zalo' : 'Message'}</span>
              </button>

              <button
                type="button"
                onClick={() => setFormatTab('image')}
                className={`min-h-[40px] px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all whitespace-nowrap min-w-0 ${
                  formatTab === 'image'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                <span className="sm:hidden">{lang === 'vi' ? 'Ảnh QR' : 'Image'}</span>
                <span className="hidden sm:inline">{lang === 'vi' ? 'Ảnh báo cáo' : 'Image Card'}</span>
              </button>

              <button
                type="button"
                onClick={() => setFormatTab('link')}
                className={`min-h-[40px] px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all whitespace-nowrap min-w-0 ${
                  formatTab === 'link'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'vi' ? 'Đường dẫn' : 'Link'}</span>
              </button>
            </div>

            {/* FORMAT 1: Ready-to-paste Zalo/Messenger Message */}
            {formatTab === 'message' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    {lang === 'vi'
                      ? 'Soạn sẵn rõ ràng để dán ngay vào Zalo, Messenger (có thể sửa thêm):'
                      : 'Ready to paste into chat apps (editable):'}
                  </span>
                  {customMessage !== null && (
                    <button
                      type="button"
                      onClick={() => setCustomMessage(null)}
                      className="text-brand font-semibold inline-flex items-center gap-1 hover:underline shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{lang === 'vi' ? 'Khôi phục mẫu' : 'Reset'}</span>
                    </button>
                  )}
                </div>

                <textarea
                  value={activeMessage}
                  onChange={(e) => setCustomMessage(e.target.value)}
                  rows={10}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-brand focus:outline-none p-3.5 text-sm text-slate-900 leading-relaxed font-sans resize-y"
                />

                {canUseWebhooks && (scenario === 'summary' || scenario === 'reminder') && (
                  activeWebhooks.length > 0 ? (
                    <div className="rounded-2xl border border-sky-200/90 bg-sky-50/50 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                          <Webhook className="w-3.5 h-3.5 text-brand shrink-0" />
                          <span>
                            {lang === 'vi' ? 'Gửi trực tiếp qua Webhook' : 'Send directly via Webhook'}
                          </span>
                        </span>
                        <button
                          type="button"
                          disabled={sendingWebhook || selectedHookIds.length === 0}
                          onClick={() => void handleSendWebhook()}
                          className="min-h-[34px] px-3 rounded-lg bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {sendingWebhook
                              ? lang === 'vi'
                                ? 'Đang gửi...'
                                : 'Sending...'
                              : lang === 'vi'
                                ? `Gửi Webhook (${selectedHookIds.length})`
                                : `Send (${selectedHookIds.length})`}
                          </span>
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeWebhooks.map((hook) => {
                          const checked = selectedHookIds.includes(hook.id);
                          return (
                            <button
                              key={hook.id}
                              type="button"
                              onClick={() => toggleWebhookSelection(hook.id)}
                              className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                                checked
                                  ? 'border-brand bg-white text-brand shadow-2xs'
                                  : 'border-slate-200 bg-white/70 text-slate-500 hover:text-slate-800'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3 shrink-0" />}
                              <span className="truncate max-w-[160px]">{hook.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : !loadingWebhooks && !webhooksUnavailable ? (
                    <p className="text-[11px] text-slate-500 flex items-center gap-1.5 px-1">
                      <Webhook className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        {lang === 'vi'
                          ? 'Mẹo: Kết nối Telegram, Discord, Slack hoặc Google Chat trong Cài đặt > Quỹ để gửi 1 chạm.'
                          : 'Tip: Connect Telegram, Discord, Slack, or Google Chat in Settings > Workspace for 1-tap sending.'}
                      </span>
                    </p>
                  ) : null
                )}
              </div>
            )}

            {/* FORMAT 2: Visual PNG Summary Card */}
            {formatTab === 'image' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs text-slate-600">
                    {lang === 'vi'
                      ? 'Xem trước ảnh tổng kết trước khi gửi vào nhóm:'
                      : 'Live preview before sharing:'}
                  </span>
                  {bankAcc?.account_number && cycle.status !== 'CLOSED' && (
                    <button
                      type="button"
                      onClick={() => setIncludeQr((v) => !v)}
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 ${
                        includeQr
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>
                        {includeQr
                          ? lang === 'vi'
                            ? 'Đang kèm mã VietQR'
                            : 'VietQR Included'
                          : lang === 'vi'
                            ? 'Không kèm VietQR'
                            : 'No VietQR'}
                      </span>
                    </button>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-100/80 p-3 flex items-center justify-center min-h-[260px]">
                  {renderingPng ? (
                    <div className="text-xs font-medium text-slate-600 py-12">
                      {lang === 'vi' ? 'Đang tạo ảnh tổng kết sắc nét...' : 'Rendering summary card...'}
                    </div>
                  ) : pngPreviewUrl ? (
                    <img
                      src={pngPreviewUrl}
                      alt={lang === 'vi' ? 'Ảnh tổng kết quỹ FundHub' : 'FundHub Summary Card'}
                      className="max-h-[420px] w-auto rounded-xl shadow-md border border-slate-200/80 object-contain"
                    />
                  ) : (
                    <div className="text-xs text-slate-500 py-12">
                      {lang === 'vi' ? 'Không thể tạo ảnh xem trước.' : 'Preview unavailable.'}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* FORMAT 3: Public Link */}
            {formatTab === 'link' && (
              <div className="space-y-3">
                {isLocalMode ? (
                  <div className="rounded-2xl border border-sky-200/80 bg-sky-50/70 p-4 sm:p-5 space-y-3">
                    <div className="flex items-start gap-3">
                      <div className="w-9 h-9 rounded-xl bg-white border border-sky-200 text-brand flex items-center justify-center shrink-0">
                        <CloudUpload className="w-4 h-4" />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <div className="text-sm font-bold text-slate-900">
                          {lang === 'vi'
                            ? 'Đăng nhập Google để bật đường dẫn công khai'
                            : 'Sign in with Google for Public Share Links'}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {lang === 'vi'
                            ? 'Quỹ này hiện đang lưu trên thiết bị của bạn. Bạn vẫn có thể gửi Tin nhắn Zalo hoặc Ảnh báo cáo VietQR ngay lập tức; để tạo đường dẫn công khai cho người khác mở từ xa, hãy đăng nhập Google để đồng bộ quỹ lên đám mây.'
                            : 'This fund is currently stored locally on your device. You can still share Zalo messages and PNG VietQR cards right now; sign in with Google to sync to the cloud and publish live web links.'}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="text-xs font-semibold text-slate-800">
                      {scenario === 'member' && selectedMember
                        ? lang === 'vi'
                          ? `Đường dẫn riêng cho ${selectedMember.display_name}`
                          : `Personal link for ${selectedMember.display_name}`
                        : lang === 'vi'
                          ? 'Đường dẫn trang công khai của kỳ quỹ'
                          : 'Public cycle page link'}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={activeShareUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        className="flex-1 min-w-0 h-11 rounded-xl border border-slate-200 bg-white px-3 text-xs font-mono text-slate-800"
                      />
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="min-h-[44px] px-3.5 rounded-xl bg-brand hover:bg-brand-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                      >
                        {copiedKey === 'link' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        <span>{copiedKey === 'link' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép' : 'Copy'}</span>
                      </button>
                    </div>

                    <p className="text-xs text-slate-600 leading-relaxed">
                      {scenario === 'member' && selectedMember
                        ? lang === 'vi'
                          ? 'Khi mở đường dẫn này, thành viên sẽ thấy ngay phần chi tiết của riêng mình và mã VietQR tự điền sẵn số tiền cần đóng, không cần đăng nhập.'
                          : 'Opening this link highlights their balance and pre-fills VietQR with their exact amount due.'
                        : lang === 'vi'
                          ? 'Thành viên mở đường dẫn này chỉ cần chạm vào tên của mình để xem phần đóng góp, lịch sử thu chi và lấy mã VietQR tự điền sẵn số tiền.'
                          : 'Members can open this link, tap their name to inspect their share, and pay with pre-filled VietQR without signing in.'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer CTA Bar */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white pb-safe shrink-0">
          {formatTab === 'message' && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={handleCopyMessage}
                className="flex-1 min-h-[46px] px-3 sm:px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs whitespace-nowrap"
              >
                {copiedKey === 'msg' ? <Check className="w-4 h-4 shrink-0" /> : <Copy className="w-4 h-4 shrink-0" />}
                <span>
                  {copiedKey === 'msg' ? (
                    lang === 'vi' ? (
                      'Đã chép tin nhắn'
                    ) : (
                      'Copied Message'
                    )
                  ) : lang === 'vi' ? (
                    <>
                      <span className="sm:hidden">Chép tin nhắn</span>
                      <span className="hidden sm:inline">Chép tin nhắn dán Zalo</span>
                    </>
                  ) : (
                    'Copy Message'
                  )}
                </span>
              </button>
              <button
                type="button"
                onClick={handleNativeShareMessage}
                className="min-h-[46px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Share2 className="w-4 h-4 text-brand" />
                <span>{lang === 'vi' ? 'Gửi nhanh' : 'Share'}</span>
              </button>
            </div>
          )}

          {formatTab === 'image' && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={!pngBlob || renderingPng}
                onClick={handleSharePng}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs disabled:opacity-50"
              >
                <Share2 className="w-4 h-4" />
                <span>{lang === 'vi' ? 'Chia sẻ ảnh ngay' : 'Share Image'}</span>
              </button>
              <button
                type="button"
                disabled={!pngBlob || renderingPng}
                onClick={handleDownloadPng}
                className="min-h-[46px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                {copiedKey === 'dl-png' ? (
                  <Check className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Download className="w-4 h-4 text-brand" />
                )}
                <span>{lang === 'vi' ? 'Tải PNG' : 'Download'}</span>
              </button>
            </div>
          )}

          {formatTab === 'link' && (
            isLocalMode ? (
              <div className="flex items-center gap-2.5">
                {onRequestGoogleSignIn ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onRequestGoogleSignIn();
                    }}
                    className="flex-1 min-h-[46px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs"
                  >
                    <CloudUpload className="w-4 h-4" />
                    <span>
                      {lang === 'vi'
                        ? 'Đăng nhập Google để bật đường dẫn công khai'
                        : 'Sign in with Google to Enable Public Link'}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 min-h-[46px] px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold"
                  >
                    {lang === 'vi' ? 'Đóng' : 'Close'}
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-brand hover:bg-brand-hover text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs"
                >
                  {copiedKey === 'link' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedKey === 'link' ? (lang === 'vi' ? 'Đã chép đường dẫn' : 'Copied Link') : lang === 'vi' ? 'Chép đường dẫn' : 'Copy Link'}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePreviewPublic}
                  className="min-h-[46px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <ExternalLink className="w-4 h-4 text-brand" />
                  <span>{lang === 'vi' ? 'Mở xem trước' : 'Preview'}</span>
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
