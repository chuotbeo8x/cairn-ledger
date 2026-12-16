import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import {
  Lang,
  PublicCycleProjection,
  PublicMemberSummary,
  PublicTransferSummary,
  SYSTEM_POOL_ID,
} from '../types/ledger.ts';
import { formatCurrency, formatDate, getMemberAmountDue } from '../core/ledgerMath.ts';
import { findBankByBin } from '../core/vietqr.ts';
import { normalizeSearchText } from '../core/searchText.ts';
import { renderSettlementCardPng } from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import { hashClaimToken } from '../services/ledger/shared.ts';
import {
  claimVirtualMemberViaMagicLink,
  fetchPublicCycle,
} from '../services/ledger/offlineAndSharingService.ts';
import { auth, signInWithGoogle } from '../lib/firebaseAuth.ts';
import { AccountLockedError } from '../core/moderation.ts';
import { accountLockedMessage } from '../services/supportContact.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { InAppBrowserNotice } from '../components/InAppBrowserNotice.tsx';
import { useDict } from '../i18n/translations.ts';

interface PublicCyclePageProps {
  publicToken: string;
  claimToken?: string;
  initialMemberId?: string;
  lang: Lang;
  onExitToApp: () => void;
}

type MemberFilter = 'all' | 'due' | 'settled';
type TxFilter = 'all' | 'in' | 'out';

type InlineTransferSummary = {
  tone: 'pay' | 'receive' | 'paid' | 'rolled';
  text: string;
};

function getTransferStatusPriority(status?: PublicTransferSummary['status']): number {
  if (status === 'ROLLED_OVER') return 1;
  if (status === 'PAID') return 2;
  return 0;
}

function formatMemberTransferSummary(
  member: PublicMemberSummary,
  memberTransfers: PublicTransferSummary[],
  currency: string,
  lang: Lang,
): InlineTransferSummary | null {
  const primary = memberTransfers[0];
  if (!primary) return null;

  const isOutgoing = primary.from_member_id === member.member_id;
  const counterpartyId = isOutgoing ? primary.to_member_id : primary.from_member_id;
  const isPool = counterpartyId === SYSTEM_POOL_ID;
  const counterparty = isPool
    ? lang === 'vi'
      ? 'Quỹ chung'
      : 'Fund pool'
    : isOutgoing
      ? primary.to_name
      : primary.from_name;
  const formattedAmt = formatCurrency(primary.amount, currency);
  const showAmount =
    !isPool ||
    memberTransfers.length > 1 ||
    primary.status === 'PAID' ||
    primary.status === 'ROLLED_OVER' ||
    Math.round(primary.amount) !== Math.round(Math.abs(member.net_position));
  const extraSuffix =
    memberTransfers.length > 1
      ? ` (+${memberTransfers.length - 1} ${lang === 'vi' ? 'lệnh' : 'more'})`
      : '';

  if (primary.status === 'PAID') {
    const text = isOutgoing
      ? lang === 'vi'
        ? `Đã chuyển ${counterparty} · ${formattedAmt}`
        : `Paid ${counterparty} · ${formattedAmt}`
      : lang === 'vi'
        ? isPool
          ? `Quỹ đã hoàn · ${formattedAmt}`
          : `Đã nhận từ ${counterparty} · ${formattedAmt}`
        : isPool
          ? `Refunded by pool · ${formattedAmt}`
          : `Received from ${counterparty} · ${formattedAmt}`;
    return { tone: 'paid', text: `${text}${extraSuffix}` };
  }

  if (primary.status === 'ROLLED_OVER') {
    const text =
      lang === 'vi' ? `Chuyển kỳ sau · ${formattedAmt}` : `Rolled over · ${formattedAmt}`;
    return { tone: 'rolled', text: `${text}${extraSuffix}` };
  }

  if (isOutgoing) {
    const base = lang === 'vi' ? `Chuyển ${counterparty}` : `Pay ${counterparty}`;
    return {
      tone: 'pay',
      text: `${base}${showAmount ? ` · ${formattedAmt}` : ''}${extraSuffix}`,
    };
  }

  const base =
    lang === 'vi'
      ? isPool
        ? `${counterparty} hoàn`
        : `Nhận từ ${counterparty}`
      : isPool
        ? `Refund from ${counterparty}`
        : `Receive from ${counterparty}`;
  return {
    tone: 'receive',
    text: `${base}${showAmount ? ` · ${formattedAmt}` : ''}${extraSuffix}`,
  };
}

function formatUpdatedTimestamp(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
}

export const PublicCyclePage: React.FC<PublicCyclePageProps> = ({
  publicToken,
  claimToken,
  initialMemberId,
  lang,
  onExitToApp,
}) => {
  const t = useDict(lang);
  const [data, setData] = useState<PublicCycleProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [claimedMsg, setClaimedMsg] = useState('');
  const [toast, setToast] = useState('');
  const [claimTokenHash, setClaimTokenHash] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string>(initialMemberId || '');
  const [selectedP2pTargetId, setSelectedP2pTargetId] = useState<string>('');
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('all');
  const [memberSearch, setMemberSearch] = useState('');
  const [txFilter, setTxFilter] = useState<TxFilter>('all');
  const [rightTab, setRightTab] = useState<'members' | 'txs'>('members');
  const [memberLimit, setMemberLimit] = useState(6);
  const [txLimit, setTxLimit] = useState(6);
  const [expandedTxId, setExpandedTxId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const qrSectionRef = useRef<HTMLDivElement | null>(null);
  const personalSectionRef = useRef<HTMLElement | null>(null);
  const membersSectionRef = useRef<HTMLDivElement | null>(null);
  const autoSelectedKeyRef = useRef<string>('');

  // Inject strict <meta name="robots" content="noindex" />
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => {
      document.head.removeChild(meta);
    };
  }, []);

  // Hash claimToken in memory and scrub it from the browser address bar to prevent Referer/history leakage
  useEffect(() => {
    let active = true;
    if (!claimToken) {
      setClaimTokenHash('');
      return;
    }
    if (window.location.search.includes('m=') || window.location.hash.includes('m=')) {
      window.history.replaceState({}, '', `/p/${publicToken}`);
    }
    hashClaimToken(claimToken).then((h) => {
      if (active) setClaimTokenHash(h);
    });
    return () => {
      active = false;
    };
  }, [claimToken, publicToken]);

  const loadPublicData = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) {
        setReloading(true);
      } else {
        setLoading(true);
      }
      setLoadError('');
      try {
        const res = await fetchPublicCycle(publicToken);
        setData(res);
        if (isManualRefresh) {
          setToast(
            lang === 'vi' ? 'Đã cập nhật dữ liệu mới nhất.' : 'Refreshed latest snapshot.',
          );
          setTimeout(() => setToast((prev) => (prev ? '' : prev)), 2400);
        }
      } catch (err) {
        setLoadError(
          (err as Error).message ||
            (lang === 'vi'
              ? 'Không thể kết nối máy chủ để tải dữ liệu quỹ.'
              : 'Unable to load shared cycle data.'),
        );
      } finally {
        setLoading(false);
        setReloading(false);
      }
    },
    [publicToken, lang],
  );

  useEffect(() => {
    void loadPublicData(false);
  }, [loadPublicData]);

  const claimedMember = useMemo(
    () =>
      data && claimTokenHash
        ? data.members_summary.find((m) => m.claim_token_hash === claimTokenHash)
        : undefined,
    [data, claimTokenHash],
  );

  // Auto-select member from #m=claimToken or #u=memberId once per target so "Xem chung" stays reset
  useEffect(() => {
    const targetId =
      claimedMember?.member_id ||
      (initialMemberId && data?.members_summary.some((m) => m.member_id === initialMemberId)
        ? initialMemberId
        : '');
    if (!targetId) return;
    const key = `${publicToken}:${targetId}`;
    if (autoSelectedKeyRef.current === key) return;
    autoSelectedKeyRef.current = key;
    setSelectedMemberId(targetId);
  }, [claimedMember, initialMemberId, data, publicToken]);

  const activeMember: PublicMemberSummary | undefined = useMemo(() => {
    if (!data || !selectedMemberId) return undefined;
    return data.members_summary.find((m) => m.member_id === selectedMemberId);
  }, [data, selectedMemberId]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? '' : prev)), 2800);
  };

  const handleCopyField = async (key: string, value: string, label: string) => {
    if (!value) return;
    await PlatformBridge.copyText(value);
    setCopiedKey(key);
    showToast(label);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1800);
  };

  const handleSelectMember = (
    memberId: string,
    options: { scrollToQr?: boolean; toggle?: boolean } = {},
  ) => {
    const { scrollToQr = false, toggle = true } = options;
    const isDeselecting = toggle && selectedMemberId === memberId;
    setSelectedMemberId(isDeselecting ? '' : memberId);
    setSelectedP2pTargetId('');
    if (!isDeselecting && scrollToQr) {
      setTimeout(() => {
        const target = personalSectionRef.current || qrSectionRef.current;
        if (typeof target?.scrollIntoView === 'function') {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 60);
    }
  };

  const handleClaimAccount = async () => {
    if (!data || !claimedMember || !claimToken) return;
    setClaiming(true);
    try {
      if (!auth.currentUser) {
        await signInWithGoogle();
      }
      await claimVirtualMemberViaMagicLink({
        workspaceId: data.workspace_id,
        memberId: claimedMember.member_id,
        claimToken,
        targetRole: claimedMember.claim_role,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              members_summary: prev.members_summary.map((m) =>
                m.member_id === claimedMember.member_id
                  ? { ...m, member_kind: 'REAL', claim_token_hash: '' }
                  : m,
              ),
            }
          : prev,
      );
      setClaimedMsg(
        lang === 'vi'
          ? `Đã liên kết tài khoản Google với "${claimedMember.display_name}" thành công!`
          : `Successfully claimed "${claimedMember.display_name}"!`,
      );
    } catch (err) {
      if (err instanceof AccountLockedError) showToast(await accountLockedMessage(lang));
      else showToast((err as Error).message || 'Không thể liên kết tài khoản.');
    } finally {
      setClaiming(false);
    }
  };

  const computedTotals = useMemo(() => {
    if (!data) return { totalIn: 0, totalOut: 0 };
    const totalIn =
      typeof data.total_contributions === 'number'
        ? data.total_contributions
        : data.members_summary.reduce((s, m) => s + m.contributions_paid, 0);
    const totalOut =
      typeof data.total_expenses === 'number'
        ? data.total_expenses
        : data.recent_transactions
            .filter((x) => x.tx_type === 'EXPENSE')
            .reduce((s, x) => s + x.base_amount, 0);
    return { totalIn, totalOut };
  }, [data]);

  const handleSharePng = async () => {
    if (!data) return;
    const transfers = (data.settlement_transfers || []).map((tr) => ({
      from: tr.from_name,
      to: tr.to_name,
      amount: tr.amount,
    }));
    const blob = await renderSettlementCardPng({
      workspaceName: data.workspace_name,
      cycleName: data.cycle_name,
      cycleCode: data.cycle_code,
      cycleStatus: data.cycle_status,
      currency: data.base_currency,
      poolBalance: data.pool_balance,
      totalContributions: computedTotals.totalIn,
      totalExpenses: computedTotals.totalOut,
      members: data.members_summary.map((m) => {
        const due = getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
        return { name: m.display_name, net: due > 0 ? -due : m.net_position };
      }),
      transfers,
      vietQr:
        !data.privacy_masked && data.bank_bin && data.account_number
          ? {
              bankBin: data.bank_bin,
              bankName: data.bank_name,
              accountNumber: data.account_number,
              accountHolder: data.account_holder,
              amount:
                activeMember &&
                getMemberAmountDue(activeMember.net_position, activeMember.unpaid_contribution_due) > 0
                  ? getMemberAmountDue(activeMember.net_position, activeMember.unpaid_contribution_due)
                  : undefined,
              purpose: activeMember?.reference_code || `${data.cycle_code} NOP QUY`,
            }
          : undefined,
    });
    await PlatformBridge.shareContent({
      title: `${data.workspace_name} · ${data.cycle_name}`,
      text: `${data.workspace_name} — ${data.cycle_name}`,
      url: window.location.href,
      fileBlob: blob,
      filename: `FundHub_${data.cycle_code}.png`,
    });
    showToast(lang === 'vi' ? 'Đã chuẩn bị ảnh & đường dẫn chia sẻ.' : 'Ready to share.');
  };

  const normalizedMemberSearch = useMemo(
    () => normalizeSearchText(memberSearch),
    [memberSearch],
  );

  const transfersByMemberId = useMemo(() => {
    const map = new Map<string, PublicTransferSummary[]>();
    if (!data?.settlement_transfers) return map;
    const append = (memberId: string, tr: PublicTransferSummary) => {
      if (!memberId || memberId === SYSTEM_POOL_ID) return;
      const list = map.get(memberId) || [];
      list.push(tr);
      map.set(memberId, list);
    };
    for (const tr of data.settlement_transfers) {
      append(tr.from_member_id, tr);
      if (tr.to_member_id !== tr.from_member_id) {
        append(tr.to_member_id, tr);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const pa = getTransferStatusPriority(a.status);
        const pb = getTransferStatusPriority(b.status);
        if (pa !== pb) return pa - pb;
        return b.amount - a.amount;
      });
    }
    return map;
  }, [data]);

  const filteredMembers = useMemo(() => {
    if (!data) return [];
    const getDue = (m: PublicMemberSummary) =>
      getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
    const sorted = [...data.members_summary].sort((a, b) => {
      const da = getDue(a);
      const db = getDue(b);
      const group = (m: PublicMemberSummary, due: number) => (due > 0 ? 0 : m.net_position > 0 ? 1 : 2);
      const ga = group(a, da);
      const gb = group(b, db);
      if (ga !== gb) return ga - gb;
      if (ga === 0) return db - da;
      if (ga === 1) return b.net_position - a.net_position;
      return a.display_name.localeCompare(b.display_name, lang === 'vi' ? 'vi' : 'en');
    });
    const byStatus =
      memberFilter === 'due'
        ? sorted.filter((m) => getDue(m) > 0)
        : memberFilter === 'settled'
          ? sorted.filter((m) => getDue(m) === 0)
          : sorted;
    if (!normalizedMemberSearch) return byStatus;
    return byStatus.filter((m) =>
      normalizeSearchText(m.display_name).includes(normalizedMemberSearch),
    );
  }, [data, memberFilter, normalizedMemberSearch, lang]);

  const filteredTxs = useMemo(() => {
    if (!data) return [];
    if (txFilter === 'in') {
      return data.recent_transactions.filter(
        (tx) => tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'SETTLE_ADVANCE',
      );
    }
    if (txFilter === 'out') {
      return data.recent_transactions.filter(
        (tx) => tx.tx_type === 'EXPENSE' || tx.tx_type === 'REFUND' || tx.tx_type === 'ADVANCE',
      );
    }
    return data.recent_transactions;
  }, [data, txFilter]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#EDF1F7] p-4 sm:p-6">
        <div className="max-w-5xl mx-auto space-y-4 animate-pulse pt-8">
          <div className="h-44 rounded-3xl bg-slate-200/90" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 h-72 rounded-2xl bg-white border border-slate-200" />
            <div className="lg:col-span-7 h-72 rounded-2xl bg-white border border-slate-200" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div className="min-h-screen bg-[#EDF1F7] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-4 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Không thể tải trang chia sẻ' : 'Could not load share page'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">{loadError}</p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={reloading}
              onClick={() => void loadPublicData(true)}
              className="min-h-[44px] w-full rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`} />
              <span>{lang === 'vi' ? 'Thử lại' : 'Retry'}</span>
            </button>
            <button
              type="button"
              onClick={onExitToApp}
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold"
            >
              {lang === 'vi' ? 'Mở ứng dụng FundHub' : 'Open FundHub'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#EDF1F7] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-4 shadow-sm">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Trang chia sẻ chưa sẵn sàng' : 'Public link not found'}
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            {lang === 'vi'
              ? 'Thủ quỹ cần mở mục "Chia sẻ & Thu quỹ" trong ứng dụng để cập nhật dữ liệu mới nhất cho kỳ này.'
              : 'The treasurer needs to share or publish this cycle first.'}
          </p>
          <button
            type="button"
            onClick={onExitToApp}
            className="min-h-[44px] w-full rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
          >
            {lang === 'vi' ? 'Mở ứng dụng FundHub' : 'Open FundHub'}
          </button>
        </div>
      </div>
    );
  }

  const amountDue = activeMember
    ? getMemberAmountDue(activeMember.net_position, activeMember.unpaid_contribution_due)
    : 0;
  const activePurpose = activeMember?.reference_code || `${data.cycle_code} NOP QUY`;
  const dueCount = data.members_summary.filter(
    (m) => getMemberAmountDue(m.net_position, m.unpaid_contribution_due) > 0,
  ).length;
  const settledCount = data.members_summary.length - dueCount;
  const visibleMembers = normalizedMemberSearch
    ? filteredMembers
    : filteredMembers.slice(0, memberLimit);
  const canClaim = Boolean(
    claimedMember &&
      activeMember?.member_id === claimedMember.member_id &&
      claimedMember.member_kind !== 'REAL' &&
      !claimedMsg,
  );
  const activeMemberTransfers = activeMember
    ? transfersByMemberId.get(activeMember.member_id) || []
    : [];

  const qrConfig = (() => {
    const resolveMemberBank = (m: PublicMemberSummary) => {
      const bankBin = (m.payment_bank_bin || '').trim();
      const accountNo = (m.payment_account_no || '').trim();
      if (!bankBin || !accountNo) return null;
      return {
        bankBin,
        bankName: m.payment_bank_name || findBankByBin(bankBin)?.name || bankBin,
        accountNumber: accountNo,
        accountHolder: (m.payment_account_name || '').trim() || m.display_name,
      };
    };

    if (activeMember && activeMember.net_position > 0) {
      const bank = resolveMemberBank(activeMember);
      const refundPurpose = `HOAN ${activePurpose}`;
      if (!bank) {
        return {
          mode: 'REFUND' as const,
          recipientMemberId: activeMember.member_id,
          recipientName: activeMember.display_name,
          purpose: refundPurpose,
          amount: activeMember.net_position,
          missingMessage:
            lang === 'vi'
              ? `${activeMember.display_name} chưa có thông tin tài khoản ngân hàng để tạo mã VietQR nhận hoàn tiền.`
              : `${activeMember.display_name} does not have bank account information yet to generate a refund VietQR.`,
          bank: null,
        };
      }
      return {
        mode: 'REFUND' as const,
        recipientMemberId: activeMember.member_id,
        recipientName: activeMember.display_name,
        purpose: refundPurpose,
        amount: activeMember.net_position,
        missingMessage: '',
        bank,
      };
    }

    if (activeMember && amountDue > 0) {
      const myPending = activeMemberTransfers.filter(
        (tr) =>
          tr.from_member_id === activeMember.member_id &&
          tr.status !== 'PAID' &&
          tr.status !== 'ROLLED_OVER',
      );
      const pendingP2p = myPending.filter((tr) => tr.to_member_id !== SYSTEM_POOL_ID);
      const hasPoolTarget = myPending.some((tr) => tr.to_member_id === SYSTEM_POOL_ID);
      const selectedP2p =
        (selectedP2pTargetId && pendingP2p.find((tr) => tr.to_member_id === selectedP2pTargetId)) ||
        (!hasPoolTarget ? pendingP2p[0] : undefined);
      if (selectedP2p) {
        const target = data.members_summary.find((m) => m.member_id === selectedP2p.to_member_id);
        const bank = target ? resolveMemberBank(target) : null;
        if (!bank) {
          return {
            mode: 'P2P' as const,
            recipientMemberId: selectedP2p.to_member_id,
            recipientName: target?.display_name || selectedP2p.to_name,
            purpose: activePurpose,
            amount: selectedP2p.amount,
            missingMessage:
              lang === 'vi'
                ? `${target?.display_name || selectedP2p.to_name} chưa có thông tin tài khoản ngân hàng để nhận chuyển khoản trực tiếp.`
                : `${target?.display_name || selectedP2p.to_name} does not have bank account details yet for direct transfer.`,
            bank: null,
          };
        }
        return {
          mode: 'P2P' as const,
          recipientMemberId: selectedP2p.to_member_id,
          recipientName: target?.display_name || selectedP2p.to_name,
          purpose: activePurpose,
          amount: selectedP2p.amount,
          missingMessage: '',
          bank,
        };
      }
    }

    const hasPoolBank = Boolean(!data.privacy_masked && data.bank_bin && data.account_number);
    return {
      mode: 'POOL' as const,
      recipientMemberId: '',
      recipientName: data.account_holder,
      purpose: activePurpose,
      amount: amountDue > 0 ? amountDue : undefined,
      missingMessage: hasPoolBank
        ? ''
        : data.privacy_masked
          ? lang === 'vi'
            ? `Trang chia sẻ đang bật chế độ ẩn danh — số tài khoản quỹ (${data.account_number || 'đã che'}) và mã VietQR được ẩn để bảo vệ riêng tư.`
            : `Privacy mask is enabled — full fund account number (${data.account_number || 'masked'}) and VietQR are hidden.`
          : lang === 'vi'
            ? 'Chưa cấu hình tài khoản ngân hàng nhận quỹ để tạo mã VietQR.'
            : 'No fund bank account configured for VietQR generation.',
      bank: hasPoolBank
        ? {
            bankBin: data.bank_bin,
            bankName: data.bank_name,
            accountNumber: data.account_number,
            accountHolder: data.account_holder,
          }
        : null,
    };
  })();

  return (
    <div className="min-h-screen bg-[#EDF1F7] pb-28 lg:pb-12">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-20 bg-white/98 lg:bg-white/95 lg:backdrop-blur-md border-b border-slate-200 px-4 py-2.5">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onExitToApp}
            className="min-h-[40px] px-2.5 rounded-xl text-xs font-semibold text-slate-800 hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4 text-slate-600" />
            <img
              src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
              alt="FundHub"
              className="w-5 h-5 object-contain"
            />
            <span>FundHub</span>
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs text-slate-600 font-medium inline-flex items-center gap-1.5 truncate">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="truncate">
                {t.cycleStatuses[data.cycle_status]}
              </span>
            </span>
            <button
              type="button"
              disabled={reloading}
              onClick={() => void loadPublicData(true)}
              title={lang === 'vi' ? 'Tải lại số liệu mới nhất' : 'Refresh snapshot'}
              aria-label={lang === 'vi' ? 'Tải lại số liệu mới nhất' : 'Refresh snapshot'}
              className="min-h-[40px] min-w-[40px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 inline-flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reloading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleSharePng}
              aria-label={lang === 'vi' ? 'Chia sẻ ảnh' : 'Share Image'}
              title={lang === 'vi' ? 'Chia sẻ ảnh' : 'Share Image'}
              className="inline-flex min-h-[40px] min-w-[40px] sm:px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 items-center justify-center gap-1.5 shrink-0"
            >
              <Share2 className="w-3.5 h-3.5 text-brand" />
              <span className="hidden sm:inline">{lang === 'vi' ? 'Chia sẻ ảnh' : 'Share Image'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-4 space-y-4">
        {/* Top Overview Row: Full-width Hero when general view; side-by-side Hero + Personal Summary on desktop when a member is selected */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch">
          {/* Compact Hero Summary Banner (Brand Blue Gradient) */}
          <section
            className={`hero-obsidian rounded-2xl p-4 sm:p-5 text-white flex flex-col justify-between gap-3 ${
              activeMember ? 'lg:col-span-6' : 'lg:col-span-12'
            }`}
          >
            <div className="space-y-0.5 min-w-0">
              <div className="text-[11px] text-sky-100/95 font-medium flex items-center gap-1.5 flex-wrap">
                <span>{t.modes[data.workspace_mode]}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {data.privacy_masked
                    ? lang === 'vi'
                      ? 'Đang ẩn tên'
                      : 'Masked'
                    : lang === 'vi'
                      ? 'Công khai'
                      : 'Public'}
                </span>
                {data.updated_at && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatUpdatedTimestamp(data.updated_at)}</span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white text-balance">
                  {data.workspace_name}
                </h1>
                <span className="text-xs sm:text-sm text-sky-100 font-medium">{data.cycle_name}</span>
              </div>
            </div>

            <div
              className={`grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1 ${
                activeMember ? 'lg:grid-cols-2' : ''
              }`}
            >
              <div
                className={`col-span-2 sm:col-span-1 rounded-xl bg-white/14 border border-white/20 px-3 sm:px-3.5 py-2 min-w-0 ${
                  activeMember ? 'lg:col-span-2' : ''
                }`}
              >
                <div className="text-[11px] sm:text-xs text-sky-100 font-medium">
                  {lang === 'vi' ? 'Tiền quỹ hiện có' : 'Fund Balance'}
                </div>
                <div className="font-mono text-lg font-bold text-white tabular-nums mt-0.5">
                  {formatCurrency(data.pool_balance, data.base_currency)}
                </div>
              </div>
              <div className="rounded-xl bg-white/12 border border-white/15 px-3 sm:px-3.5 py-2 min-w-0">
                <div className="text-[11px] sm:text-xs text-sky-100 font-medium">
                  {lang === 'vi' ? 'Tổng thu' : 'Collected'}
                </div>
                <div
                  className={`font-mono font-bold text-emerald-200 tabular-nums mt-0.5 ${
                    activeMember ? 'text-sm sm:text-lg lg:text-base' : 'text-sm sm:text-lg'
                  }`}
                >
                  {formatCurrency(computedTotals.totalIn, data.base_currency)}
                </div>
              </div>
              <div className="rounded-xl bg-white/12 border border-white/15 px-3 sm:px-3.5 py-2 min-w-0">
                <div className="text-[11px] sm:text-xs text-sky-100 font-medium">
                  {lang === 'vi' ? 'Tổng chi' : 'Spent'}
                </div>
                <div
                  className={`font-mono font-bold text-white tabular-nums mt-0.5 ${
                    activeMember ? 'text-sm sm:text-lg lg:text-base' : 'text-sm sm:text-lg'
                  }`}
                >
                  {formatCurrency(computedTotals.totalOut, data.base_currency)}
                </div>
              </div>
            </div>
          </section>

          {/* Personal Status Card (same top row on desktop, directly below hero on mobile) */}
          {activeMember && (
            <section
              ref={personalSectionRef}
              className="lg:col-span-6 bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-3 shadow-2xs scroll-mt-16"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-brand">
                    {lang === 'vi' ? 'Chi tiết phần của bạn' : 'Your Personal Summary'}
                  </div>
                  <h2 className="text-lg font-bold text-slate-900 truncate mt-0.5">
                    {activeMember.display_name}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemberId('');
                    setSelectedP2pTargetId('');
                    setRightTab('members');
                    setTimeout(() => {
                      if (typeof membersSectionRef.current?.scrollIntoView === 'function') {
                        membersSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }
                    }, 60);
                  }}
                  className="min-h-[32px] px-3 rounded-lg text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 hover:text-slate-900 inline-flex items-center gap-1 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{lang === 'vi' ? 'Xem chung' : 'Reset'}</span>
                </button>
              </div>

              <div
                className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                  amountDue > 0
                    ? 'bg-red-50/70 border-red-100'
                    : 'bg-emerald-50/70 border-emerald-100'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-slate-600">
                    {amountDue > 0
                      ? lang === 'vi'
                        ? 'Cần đóng thêm'
                        : 'Amount Due'
                      : activeMember.net_position > 0
                        ? lang === 'vi'
                          ? 'Được nhận lại'
                          : 'Refundable'
                        : lang === 'vi'
                          ? 'Trạng thái'
                          : 'Status'}
                  </div>
                  <div
                    className={`font-mono text-xl font-bold tabular-nums mt-0.5 ${
                      amountDue > 0 ? 'text-red-600' : 'text-emerald-700'
                    }`}
                  >
                    {amountDue > 0
                      ? formatCurrency(amountDue, data.base_currency)
                      : activeMember.net_position > 0
                        ? formatCurrency(activeMember.net_position, data.base_currency, true)
                        : lang === 'vi'
                          ? 'Đã đủ ✓'
                          : 'Settled ✓'}
                  </div>
                </div>

                {amountDue > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleCopyField(
                        'amt',
                        String(Math.round(amountDue)),
                        lang === 'vi' ? 'Đã chép số tiền cần đóng.' : 'Copied amount due.',
                      )
                    }
                    className="min-h-[36px] px-3 rounded-lg border border-red-200/80 bg-white hover:bg-red-50/60 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0 shadow-2xs"
                  >
                    {copiedKey === 'amt' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-brand shrink-0" />
                    )}
                    <span>
                      {copiedKey === 'amt'
                        ? lang === 'vi'
                          ? 'Đã chép'
                          : 'Copied'
                        : lang === 'vi'
                          ? 'Chép số tiền'
                          : 'Copy amount'}
                    </span>
                  </button>
                )}
              </div>

              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 min-w-0">
                    <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'Đã đóng' : 'Paid'}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatCurrency(activeMember.contributions_paid + activeMember.p2p_paid, data.base_currency)}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 min-w-0">
                    <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'Phần chi' : 'Share'}</div>
                    <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                      {formatCurrency(activeMember.expense_shares, data.base_currency)}
                    </div>
                  </div>
                </div>

                {activeMember.reference_code && (
                  <div className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-500">
                        {lang === 'vi' ? 'Nội dung CK' : 'Ref Code'}
                      </div>
                      <div className="font-mono font-bold text-slate-900 break-all mt-0.5">
                        {activeMember.reference_code}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={lang === 'vi' ? 'Chép nội dung CK' : 'Copy ref code'}
                      onClick={() =>
                        handleCopyField(
                          'personal_ref',
                          activeMember.reference_code,
                          lang === 'vi'
                            ? `Đã chép nội dung CK: ${activeMember.reference_code}`
                            : 'Copied reference code.',
                        )
                      }
                      className="min-h-[32px] px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedKey === 'personal_ref' ? (
                        <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                      ) : (
                        <Copy className="w-3 h-3 text-brand shrink-0" />
                      )}
                      <span>
                        {copiedKey === 'personal_ref'
                          ? lang === 'vi'
                            ? 'Đã chép'
                            : 'Copied'
                          : lang === 'vi'
                            ? 'Chép'
                            : 'Copy'}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {activeMemberTransfers.length > 0 && (() => {
                const selectableP2pCount = activeMemberTransfers.filter(
                  (tr) =>
                    tr.from_member_id === activeMember.member_id &&
                    tr.to_member_id !== SYSTEM_POOL_ID &&
                    tr.status !== 'PAID' &&
                    tr.status !== 'ROLLED_OVER',
                ).length;
                const poolLabel = lang === 'vi' ? 'Quỹ chung' : 'Fund pool';
                return (
                  <div className="pt-3 border-t border-slate-100 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600">
                      {lang === 'vi' ? 'Lệnh quyết toán liên quan' : 'Settlement Transfers'}
                    </div>
                    <div className="space-y-1">
                      {activeMemberTransfers.map((tr, idx) => {
                        const isOutgoing = tr.from_member_id === activeMember.member_id;
                        const canSelectQr =
                          isOutgoing &&
                          tr.to_member_id !== SYSTEM_POOL_ID &&
                          tr.status !== 'PAID' &&
                          tr.status !== 'ROLLED_OVER' &&
                          selectableP2pCount > 1;
                        const isQrTarget =
                          canSelectQr &&
                          qrConfig.mode === 'P2P' &&
                          qrConfig.recipientMemberId === tr.to_member_id;
                        const fromLabel =
                          tr.from_member_id === SYSTEM_POOL_ID ? poolLabel : tr.from_name;
                        const toLabel =
                          tr.to_member_id === SYSTEM_POOL_ID ? poolLabel : tr.to_name;
                        const rowBody = (
                          <>
                            <div className="min-w-0 flex items-center gap-1.5 flex-wrap text-xs">
                              <span className="font-semibold text-slate-900 truncate">
                                {fromLabel}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="font-semibold text-slate-800 truncate">
                                {toLabel}
                              </span>
                              {tr.status === 'PAID' && (
                                <span className="text-[11px] font-semibold text-emerald-700">
                                  · {lang === 'vi' ? 'Đã xong' : 'Paid'}
                                </span>
                              )}
                              {tr.status === 'ROLLED_OVER' && (
                                <span className="text-[11px] font-semibold text-slate-500">
                                  · {lang === 'vi' ? 'Chuyển kỳ sau' : 'Rolled over'}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-xs font-bold text-brand tabular-nums shrink-0">
                              {formatCurrency(tr.amount, data.base_currency)}
                            </span>
                          </>
                        );
                        return canSelectQr ? (
                          <button
                            key={`${tr.from_member_id}-${tr.to_member_id}-${idx}`}
                            type="button"
                            aria-pressed={isQrTarget}
                            onClick={() => setSelectedP2pTargetId(tr.to_member_id)}
                            className={`w-full text-left px-2.5 py-2 rounded-xl border flex items-center justify-between gap-2 transition-colors ${
                              isQrTarget
                                ? 'border-brand bg-sky-50/80'
                                : 'border-slate-200 bg-slate-50/60 hover:bg-white'
                            }`}
                          >
                            {rowBody}
                          </button>
                        ) : (
                          <div
                            key={`${tr.from_member_id}-${tr.to_member_id}-${idx}`}
                            className="px-2.5 py-2 rounded-xl border border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2"
                          >
                            {rowBody}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {canClaim && (
                <div className="space-y-2 pt-1">
                  <p className="text-[11px] text-slate-600">
                    {lang === 'vi'
                      ? 'Liên kết tài khoản để tự theo dõi phần của bạn trong quỹ:'
                      : 'Link your account to track your profile in this fund:'}
                  </p>
                  {!auth.currentUser && (
                    <InAppBrowserNotice
                      lang={lang}
                      copyUrl={
                        claimToken && typeof window !== 'undefined'
                          ? `${window.location.origin}/p/${publicToken}#m=${encodeURIComponent(claimToken)}`
                          : undefined
                      }
                    />
                  )}
                  <GoogleSignInButton
                    lang={lang}
                    variant="continue"
                    size="md"
                    fullWidth
                    loading={claiming}
                    loadingText={lang === 'vi' ? 'Đang liên kết...' : 'Linking...'}
                    onClick={handleClaimAccount}
                  />
                </div>
              )}

              {claimedMsg && (
                <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-800 font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{claimedMsg}</span>
                </div>
              )}
            </section>
          )}
        </div>

        {/* Responsive 2-Column Workspace on Desktop, Single-Column Flow on Mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* LEFT COLUMN (Mobile top): VietQR */}
          <div ref={qrSectionRef} className="lg:col-span-5 space-y-4 scroll-mt-16">

            {!activeMember && data.members_summary.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setRightTab('members');
                  setTimeout(() => {
                    if (typeof membersSectionRef.current?.scrollIntoView === 'function') {
                      membersSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                  }, 40);
                }}
                className="lg:hidden w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 flex items-center justify-between gap-2 shadow-2xs"
              >
                <span className="text-left leading-snug">
                  {lang === 'vi'
                    ? 'Chọn tên bạn ở danh sách bên dưới để lấy mã QR riêng'
                    : 'Tap your name in the list below for your personal QR'}
                </span>
                <ChevronDown className="w-4 h-4 text-brand shrink-0" />
              </button>
            )}

            {/* Native EMVCo VietQR Card */}
            {qrConfig.bank ? (
              <div className="space-y-2">
                {qrConfig.mode === 'REFUND' && (
                  <div className="px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900">
                    {lang === 'vi'
                      ? `Tài khoản nhận hoàn tiền của ${qrConfig.recipientName}`
                      : `Refund bank account for ${qrConfig.recipientName}`}
                  </div>
                )}
                {qrConfig.mode === 'P2P' && (
                  <div className="px-3.5 py-2 rounded-xl bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900">
                    {lang === 'vi'
                      ? `Tài khoản nhận trực tiếp của ${qrConfig.recipientName}`
                      : `Direct transfer account for ${qrConfig.recipientName}`}
                  </div>
                )}
                <VietQrCard
                  bankBin={qrConfig.bank.bankBin}
                  bankName={qrConfig.bank.bankName}
                  accountNumber={qrConfig.bank.accountNumber}
                  accountHolder={qrConfig.bank.accountHolder}
                  amount={qrConfig.amount}
                  currency={data.base_currency}
                  purpose={qrConfig.purpose}
                  cycleStatus={data.cycle_status}
                  lang={lang}
                  compact
                />
              </div>
            ) : (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs font-medium text-amber-900">
                {qrConfig.missingMessage}
              </div>
            )}
          </div>

          {/* RIGHT COLUMN: Tabbed Members Overview & Transparent Transaction Feed (Lazy-paginated) */}
          <div ref={membersSectionRef} className="lg:col-span-7 scroll-mt-16">
            <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
              <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setRightTab('members')}
                    className={`min-h-[38px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      rightTab === 'members' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lang === 'vi'
                      ? `Thành viên (${data.members_summary.length})`
                      : `Members (${data.members_summary.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab('txs')}
                    className={`min-h-[38px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      rightTab === 'txs' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lang === 'vi'
                      ? `Sao kê (${data.recent_transactions.length})`
                      : `Ledger (${data.recent_transactions.length})`}
                  </button>
                </div>

                {rightTab === 'members' ? (
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setMemberFilter('all');
                        setMemberLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        memberFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Tất cả' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMemberFilter('due');
                        setMemberLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        memberFilter === 'due' ? 'bg-white text-red-600 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Cần đóng' : 'Due'} ({dueCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMemberFilter('settled');
                        setMemberLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        memberFilter === 'settled' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Đủ / Dư' : 'OK'} ({settledCount})
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setTxFilter('all');
                        setTxLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        txFilter === 'all' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Tất cả' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTxFilter('in');
                        setTxLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        txFilter === 'in' ? 'bg-white text-emerald-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Thu' : 'In'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTxFilter('out');
                        setTxLimit(6);
                      }}
                      className={`min-h-[34px] px-2.5 rounded-md transition-colors whitespace-nowrap ${
                        txFilter === 'out' ? 'bg-white text-red-600 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      {lang === 'vi' ? 'Chi' : 'Out'}
                    </button>
                  </div>
                )}
              </div>

              {rightTab === 'members' && data.members_summary.length > 0 && (
                <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/50 space-y-2">
                  {data.members_summary.length > 6 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="search"
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        placeholder={lang === 'vi' ? 'Tìm nhanh tên thành viên...' : 'Search member name...'}
                        aria-label={lang === 'vi' ? 'Tìm nhanh tên thành viên' : 'Search member name'}
                        className="w-full h-9 pl-8 pr-8 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand [&::-webkit-search-cancel-button]:appearance-none"
                      />
                      {memberSearch && (
                        <button
                          type="button"
                          onClick={() => setMemberSearch('')}
                          aria-label={lang === 'vi' ? 'Xóa tìm kiếm' : 'Clear search'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 inline-flex items-center justify-center"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-500">
                    {activeMember
                      ? lang === 'vi'
                        ? `Đang xem phần của ${activeMember.display_name} · Chạm lại để xem chung`
                        : `Viewing ${activeMember.display_name} · Tap again to reset`
                      : lang === 'vi'
                        ? 'Chạm vào tên bạn để xem phần riêng & mã QR'
                        : 'Tap your name to view your breakdown & VietQR'}
                  </div>
                </div>
              )}

              {rightTab === 'members' ? (
                <div className="divide-y divide-slate-100">
                  {filteredMembers.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      {normalizedMemberSearch
                        ? lang === 'vi'
                          ? 'Không tìm thấy thành viên phù hợp.'
                          : 'No matching members found.'
                        : lang === 'vi'
                          ? 'Không có thành viên nào trong mục này.'
                          : 'No members in this group.'}
                    </div>
                  ) : (
                    visibleMembers.map((m) => {
                      const isSelected = activeMember?.member_id === m.member_id;
                      const memberTransfers = transfersByMemberId.get(m.member_id) || [];
                      const transferSummary =
                        memberTransfers.length > 0
                          ? formatMemberTransferSummary(
                              m,
                              memberTransfers,
                              data.base_currency,
                              lang,
                            )
                          : null;
                      return (
                        <button
                          key={m.member_id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() =>
                            handleSelectMember(m.member_id, { scrollToQr: true, toggle: true })
                          }
                          className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                            isSelected ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className={`font-semibold text-xs sm:text-sm truncate ${isSelected ? 'text-brand' : 'text-slate-900'}`}>
                                {m.display_name}
                              </span>
                              {isSelected && (
                                <span className="text-[11px] font-semibold text-brand shrink-0">
                                  · {lang === 'vi' ? 'Đang chọn' : 'Selected'}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                              <span className="whitespace-nowrap">
                                {lang === 'vi' ? 'Đóng' : 'Paid'}{' '}
                                {formatCurrency(m.contributions_paid + m.p2p_paid, data.base_currency)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="whitespace-nowrap">
                                {lang === 'vi' ? 'Chi' : 'Share'}{' '}
                                {formatCurrency(m.expense_shares, data.base_currency)}
                              </span>
                            </div>
                            {transferSummary && (
                              <div
                                className={`mt-1 flex items-center gap-1 text-[11px] font-medium min-w-0 ${
                                  transferSummary.tone === 'pay'
                                    ? 'text-brand'
                                    : transferSummary.tone === 'receive' || transferSummary.tone === 'paid'
                                      ? 'text-emerald-700'
                                      : 'text-slate-500'
                                }`}
                              >
                                {transferSummary.tone === 'paid' && (
                                  <Check className="w-3 h-3 shrink-0 text-emerald-600" />
                                )}
                                {transferSummary.tone === 'pay' && (
                                  <ArrowRight className="w-3 h-3 shrink-0 text-brand" />
                                )}
                                {transferSummary.tone === 'receive' && (
                                  <ArrowDownLeft className="w-3 h-3 shrink-0 text-emerald-600" />
                                )}
                                <span className="truncate">{transferSummary.text}</span>
                              </div>
                            )}
                          </div>
                          {(() => {
                            const memberDue = getMemberAmountDue(m.net_position, m.unpaid_contribution_due);
                            const displayValue =
                              memberDue > 0 && m.net_position >= 0 ? -memberDue : m.net_position;
                            const isDue = memberDue > 0;
                            return (
                              <div className="text-right shrink-0">
                                <div
                                  className={`font-mono text-xs sm:text-sm font-bold tabular-nums ${
                                    isDue
                                      ? 'text-red-600'
                                      : m.net_position > 0
                                        ? 'text-emerald-700'
                                        : 'text-slate-600'
                                  }`}
                                >
                                  {formatCurrency(displayValue, data.base_currency, displayValue !== 0)}
                                </div>
                                <div className="text-[11px] text-slate-400">
                                  {isDue
                                    ? lang === 'vi'
                                      ? 'Cần đóng'
                                      : 'Due'
                                    : m.net_position > 0
                                      ? lang === 'vi'
                                        ? 'Nhận lại'
                                        : 'Refund'
                                      : lang === 'vi'
                                        ? 'Đã đủ'
                                        : 'Settled'}
                                </div>
                              </div>
                            );
                          })()}
                        </button>
                      );
                    })
                  )}
                  {!normalizedMemberSearch && filteredMembers.length > memberLimit && (
                    <div className="p-2.5 text-center bg-slate-50/60">
                      <button
                        type="button"
                        onClick={() => setMemberLimit((c) => c + 8)}
                        className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        {lang === 'vi'
                          ? `Xem thêm (${filteredMembers.length - memberLimit} người)`
                          : `Load more (${filteredMembers.length - memberLimit})`}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs sm:text-sm">
                  {filteredTxs.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-slate-500">
                      {lang === 'vi' ? 'Chưa có giao dịch nào trong mục này.' : 'No transactions yet.'}
                    </div>
                  ) : (
                    filteredTxs.slice(0, txLimit).map((tx) => {
                      const isInflow =
                        tx.tx_type === 'CONTRIBUTION' || tx.tx_type === 'SETTLE_ADVANCE';
                      const hasSplits = Boolean(tx.splits && tx.splits.length > 0);
                      const isExpanded = expandedTxId === tx.id;
                      return (
                        <div key={tx.id} className="px-4 py-2.5">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-start gap-2 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                  isInflow
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {isInflow ? (
                                  <ArrowDownLeft className="w-3.5 h-3.5" />
                                ) : (
                                  <ArrowUpRight className="w-3.5 h-3.5" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 break-words">
                                  {tx.title}
                                </div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1 flex-wrap mt-0.5">
                                  <span>{tx.payer_name}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{t.txTypes[tx.tx_type]}</span>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatDate(tx.occurred_at)}</span>
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0 flex flex-col items-end gap-0.5">
                              <span
                                className={`font-mono font-bold tabular-nums ${
                                  isInflow ? 'text-emerald-700' : 'text-slate-900'
                                }`}
                              >
                                {isInflow ? '+' : '-'}
                                {formatCurrency(tx.base_amount, data.base_currency)}
                              </span>
                              {hasSplits && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedTxId(isExpanded ? null : tx.id)}
                                  className="text-[11px] font-semibold text-brand inline-flex items-center gap-0.5 hover:underline"
                                >
                                  <span>
                                    {lang === 'vi'
                                      ? `${tx.splits!.length} người`
                                      : `${tx.splits!.length} splits`}
                                  </span>
                                  {isExpanded ? (
                                    <ChevronUp className="w-3 h-3" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>

                          {hasSplits && isExpanded && (
                            <div className="mt-2 ml-9 rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-1.5 space-y-1">
                              {tx.splits!.map((sp, sIdx) => (
                                <div
                                  key={`${tx.id}-sp-${sIdx}`}
                                  className="flex items-center justify-between text-[11px]"
                                >
                                  <span className="text-slate-700 font-medium">{sp.name}</span>
                                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                                    {formatCurrency(sp.amount, data.base_currency)}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                  {filteredTxs.length > txLimit && (
                    <div className="p-2.5 text-center bg-slate-50/60">
                      <button
                        type="button"
                        onClick={() => setTxLimit((c) => c + 8)}
                        className="min-h-[38px] px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                      >
                        {lang === 'vi'
                          ? `Xem thêm (${filteredTxs.length - txLimit} giao dịch)`
                          : `Load more (${filteredTxs.length - txLimit})`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      </main>

      {/* Fixed Mobile Thumb-Zone Bottom Action Bar (separate STK & Transfer Note copy buttons!) */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/98 border-t border-slate-200 px-3 py-2.5 pb-safe shadow-[0_-4px_16px_-6px_rgba(15,23,42,0.08)]">
        <div className="max-w-xl mx-auto flex items-center gap-1.5 sm:gap-2">
          {!data.privacy_masked && qrConfig.bank?.accountNumber && data.cycle_status !== 'CLOSED' && (
            <>
              <button
                type="button"
                onClick={() =>
                  handleCopyField(
                    'stk',
                    qrConfig.bank!.accountNumber,
                    lang === 'vi'
                      ? `Đã chép STK: ${qrConfig.bank!.accountNumber}`
                      : 'Copied account number.',
                  )
                }
                className="flex-1 min-w-0 min-h-[44px] px-2 sm:px-3 rounded-xl border border-slate-200 bg-white text-[11px] sm:text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                {copiedKey === 'stk' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-brand shrink-0" />
                )}
                <span className="truncate">{copiedKey === 'stk' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Chép STK' : 'Copy Acc'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  handleCopyField(
                    'ref',
                    qrConfig.purpose,
                    lang === 'vi' ? `Đã chép nội dung CK: ${qrConfig.purpose}` : 'Copied transfer note.',
                  )
                }
                className="flex-1 min-w-0 min-h-[44px] px-2 sm:px-3 rounded-xl border border-slate-200 bg-white text-[11px] sm:text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                {copiedKey === 'ref' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-brand shrink-0" />
                )}
                <span className="truncate">{copiedKey === 'ref' ? (lang === 'vi' ? 'Đã chép' : 'Copied') : lang === 'vi' ? 'Nội dung' : 'Note'}</span>
              </button>
            </>
          )}

          {canClaim ? (
            <button
              type="button"
              disabled={claiming}
              onClick={handleClaimAccount}
              className="min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <UserCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>{claiming ? '...' : lang === 'vi' ? 'Nhận TK' : 'Claim'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSharePng}
              className="min-h-[44px] px-3 sm:px-3.5 rounded-xl bg-brand text-white hover:bg-brand-hover text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Share2 className="w-4 h-4 shrink-0" />
              <span>{lang === 'vi' ? 'Chia sẻ' : 'Share'}</span>
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-xl shadow-lg max-w-xs text-center">
          {toast}
        </div>
      )}
    </div>
  );
};
