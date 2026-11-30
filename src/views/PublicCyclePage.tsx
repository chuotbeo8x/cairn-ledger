import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  Share2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Lang, PublicCycleProjection } from '../types/ledger.ts';
import { formatCurrency, formatDate } from '../core/ledgerMath.ts';
import { renderSettlementCardPng } from '../core/exportEngine.ts';
import { PlatformBridge } from '../core/platformBridge.ts';
import {
  claimVirtualMemberViaMagicLink,
  fetchPublicCycle,
  hashClaimToken,
} from '../services/ledgerService.ts';
import { auth, signInWithGoogle } from '../lib/firebase.ts';
import { VietQrCard } from '../components/VietQrCard.tsx';
import { useDict } from '../i18n/translations.ts';

interface PublicCyclePageProps {
  publicToken: string;
  claimToken?: string;
  lang: Lang;
  onExitToApp: () => void;
}

export const PublicCyclePage: React.FC<PublicCyclePageProps> = ({
  publicToken,
  claimToken,
  lang,
  onExitToApp,
}) => {
  const t = useDict(lang);
  const [data, setData] = useState<PublicCycleProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [claimedMsg, setClaimedMsg] = useState('');
  const [toast, setToast] = useState('');
  const [claimTokenHash, setClaimTokenHash] = useState('');

  // Inject strict <meta name="robots" content="noindex" /> per specification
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

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchPublicCycle(publicToken)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [publicToken]);

  const highlightedMember =
    data && claimTokenHash
      ? data.members_summary.find((m) => m.claim_token_hash === claimTokenHash)
      : undefined;

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2800);
  };

  const handleClaimAccount = async () => {
    if (!data || !highlightedMember || !claimToken) return;
    setClaiming(true);
    try {
      if (!auth.currentUser) {
        await signInWithGoogle();
      }
      await claimVirtualMemberViaMagicLink({
        workspaceId: data.workspace_id,
        memberId: highlightedMember.member_id,
        claimToken,
      });
      setClaimedMsg(
        lang === 'vi'
          ? `Đã liên kết tài khoản Google với "${highlightedMember.display_name}" thành công!`
          : `Successfully claimed "${highlightedMember.display_name}"!`,
      );
    } catch (err) {
      showToast((err as Error).message || 'Không thể liên kết tài khoản.');
    } finally {
      setClaiming(false);
    }
  };

  const handleSharePng = async () => {
    if (!data) return;
    const blob = await renderSettlementCardPng({
      workspaceName: data.workspace_name,
      cycleName: data.cycle_name,
      cycleCode: data.cycle_code,
      cycleStatus: data.cycle_status,
      currency: data.base_currency,
      poolBalance: data.pool_balance,
      totalExpenses: data.recent_transactions
        .filter((x) => x.tx_type === 'EXPENSE')
        .reduce((s, x) => s + x.base_amount, 0),
      members: data.members_summary.map((m) => ({ name: m.display_name, net: m.net_position })),
      transfers: [],
      vietQr: {
        bankBin: data.bank_bin,
        bankName: data.bank_name,
        accountNumber: data.account_number,
        accountHolder: data.account_holder,
        amount: highlightedMember && highlightedMember.net_position < 0 ? Math.abs(highlightedMember.net_position) : undefined,
        purpose: highlightedMember?.reference_code || `${data.cycle_code} QUY`,
      },
    });
    await PlatformBridge.shareContent({
      title: `${data.workspace_name} · ${data.cycle_name}`,
      text: `${data.workspace_name} — ${data.cycle_name}`,
      url: window.location.href,
      fileBlob: blob,
      filename: `FundHub_${data.cycle_code}.png`,
    });
    showToast(lang === 'vi' ? 'Đã chuẩn bị ảnh & liên kết chia sẻ Zalo.' : 'Ready to share.');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6 text-sm text-slate-500">
        {lang === 'vi' ? 'Đang tải bảng công khai kỳ quỹ...' : 'Loading public cycle summary...'}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-slate-200 rounded-2xl p-6 text-center space-y-4">
          <h2 className="text-base font-bold text-slate-900">
            {lang === 'vi' ? 'Liên kết công khai chưa được phát hành' : 'Public link not found'}
          </h2>
          <p className="text-xs text-slate-500">
            {lang === 'vi'
              ? 'Thủ quỹ cần nhấn "Xem trang chia sẻ" trong ứng dụng để cập nhật dữ liệu kỳ quỹ này.'
              : 'The workspace treasurer needs to publish this cycle snapshot first.'}
          </p>
          <button
            type="button"
            onClick={onExitToApp}
            className="min-h-[44px] w-full rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold"
          >
            {lang === 'vi' ? 'Về ứng dụng FundHub' : 'Open FundHub'}
          </button>
        </div>
      </div>
    );
  }

  const amountDue = highlightedMember && highlightedMember.net_position < 0 ? Math.abs(highlightedMember.net_position) : 0;
  const activePurpose = highlightedMember?.reference_code || `${data.cycle_code} NOP QUY`;

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      {/* Compact Zalo-friendly Header */}
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-4 py-3">
        <div className="max-w-xl mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onExitToApp}
            className="min-h-[40px] px-2.5 rounded-xl text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <img src="/assets/aistudio/logo-fundhub_9886d8fa.svg" alt="FundHub" className="w-5 h-5 object-contain" />
            <span>FundHub</span>
          </button>
          <div className="text-xs text-slate-500 font-mono flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            <span>{data.cycle_code} · {t.cycleStatuses[data.cycle_status]}</span>
          </div>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 py-5 space-y-5">
        {/* Cycle Hero Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
          <div className="text-xs text-slate-500">
            {t.modes[data.workspace_mode]} · {data.privacy_masked ? 'Đang ẩn tên thành viên' : 'Công khai minh bạch'}
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">{data.workspace_name}</h1>
          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <span className="text-xs text-slate-500">{data.cycle_name}</span>
            <div className="text-right">
              <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'Số dư Quỹ chung' : 'Pool Balance'}</div>
              <div className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
                {formatCurrency(data.pool_balance, data.base_currency)}
              </div>
            </div>
          </div>
        </section>

        {/* Highlighted Member Magic Link Breakdown */}
        {highlightedMember && (
          <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs text-emerald-700 font-semibold">
                  {lang === 'vi' ? 'Chi tiết phần của bạn' : 'Your Personal Summary'}
                </div>
                <h2 className="text-lg font-bold text-slate-900">{highlightedMember.display_name}</h2>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">{lang === 'vi' ? 'Chênh lệch của bạn' : 'Your Balance'}</div>
                <div
                  className={`font-mono text-lg font-bold tabular-nums ${
                    highlightedMember.net_position >= 0 ? 'text-emerald-700' : 'text-red-600'
                  }`}
                >
                  {formatCurrency(highlightedMember.net_position, data.base_currency, true)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
              <div>
                <div className="text-slate-500">{lang === 'vi' ? 'Đã đóng' : 'Paid'}</div>
                <div className="font-mono font-semibold text-slate-900">
                  {formatCurrency(highlightedMember.contributions_paid + highlightedMember.p2p_paid, data.base_currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'vi' ? 'Phần chi' : 'Share'}</div>
                <div className="font-mono font-semibold text-slate-900">
                  {formatCurrency(highlightedMember.expense_shares, data.base_currency)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'vi' ? 'Nội dung chuyển khoản' : 'Transfer Note'}</div>
                <div className="font-mono font-semibold text-slate-900">{highlightedMember.reference_code}</div>
              </div>
            </div>

            {claimedMsg && (
              <div className="text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{claimedMsg}</span>
              </div>
            )}
          </section>
        )}

        {/* Native EMVCo VietQR Card */}
        <VietQrCard
          bankBin={data.bank_bin}
          bankName={data.bank_name}
          accountNumber={data.account_number}
          accountHolder={data.account_holder}
          amount={amountDue > 0 ? amountDue : undefined}
          purpose={activePurpose}
          cycleStatus={data.cycle_status}
          lang={lang}
        />

        {/* Member Summary Table */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
            {lang === 'vi' ? 'Tổng hợp thành viên' : 'Members Overview'}
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            {data.members_summary.map((m) => (
              <div key={m.member_id} className="px-4 py-3 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-slate-900">{m.display_name}</div>
                  <div className="text-xs text-slate-500 font-mono">
                    {lang === 'vi' ? 'Đóng' : 'Paid'} {formatCurrency(m.contributions_paid + m.p2p_paid, data.base_currency)} ·{' '}
                    {lang === 'vi' ? 'Chi' : 'Share'} {formatCurrency(m.expense_shares, data.base_currency)}
                  </div>
                </div>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    m.net_position > 0 ? 'text-emerald-700' : m.net_position < 0 ? 'text-red-600' : 'text-slate-500'
                  }`}
                >
                  {formatCurrency(m.net_position, data.base_currency, true)}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Approved Recent Transactions */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
            {lang === 'vi' ? 'Các giao dịch gần đây' : 'Recent Transactions'}
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            {data.recent_transactions.map((tx) => (
              <div key={tx.id} className="px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500">
                    <span className="font-mono">#{tx.server_seq}</span> · {t.txTypes[tx.tx_type]} · {formatDate(tx.occurred_at)}
                  </div>
                  <div className="font-medium text-slate-900 truncate">{tx.title}</div>
                  <div className="text-xs text-slate-500">{tx.payer_name}</div>
                </div>
                <span className="font-mono font-semibold tabular-nums text-slate-900 shrink-0">
                  {formatCurrency(tx.base_amount, data.base_currency)}
                </span>
              </div>
            ))}
          </div>
        </section>
      </main>

      {/* Fixed Thumb-Zone Bottom Action Bar (<= 15% viewport height, pb-safe) */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-4 py-2.5 pb-safe">
        <div className="max-w-xl mx-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleSharePng}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5"
          >
            <Share2 className="w-4 h-4 text-emerald-600" />
            <span>{lang === 'vi' ? 'Chia sẻ ảnh' : 'Share Image'}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await PlatformBridge.copyText(`${data.account_number} | ${activePurpose}`);
              showToast(lang === 'vi' ? 'Đã chép STK & Nội dung chuyển khoản.' : 'Copied account & ref.');
            }}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5"
          >
            <Copy className="w-4 h-4" />
            <span>{lang === 'vi' ? 'Chép STK & Mã' : 'Copy Bank Ref'}</span>
          </button>

          {highlightedMember && highlightedMember.member_kind !== 'REAL' && !claimedMsg && (
            <button
              type="button"
              disabled={claiming}
              onClick={handleClaimAccount}
              className="min-h-[44px] px-4 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <UserCheck className="w-4 h-4 text-emerald-400" />
              <span>{claiming ? '...' : lang === 'vi' ? 'Nhận tài khoản' : 'Claim'}</span>
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-xl shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
};
