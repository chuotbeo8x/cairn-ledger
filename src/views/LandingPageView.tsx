import React, { useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Check,
  EyeOff,
  FileSpreadsheet,
  HardDrive,
  Mic,
  QrCode,
  Share2,
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
} from 'lucide-react';
import { Lang, WorkspaceMode } from '../types/ledger.ts';
import { PWAInstallButton } from '../components/PWAInstallButton.tsx';
import { LangFlag } from '../components/LangFlag.tsx';
import { GoogleSignInButton } from '../components/GoogleSignInButton.tsx';
import { InAppBrowserNotice } from '../components/InAppBrowserNotice.tsx';

interface LandingPageViewProps {
  lang: Lang;
  signingIn: boolean;
  toast: string;
  localFundCount?: number;
  onSignIn: () => Promise<void>;
  onUseLocalMode?: () => void;
  onToggleLang: () => void;
  onNavigateLegal: (path: '/privacy/' | '/terms/') => void;
}

interface PreviewScenario {
  mode: WorkspaceMode;
  tabVi: string;
  tabEn: string;
  fundNameVi: string;
  fundNameEn: string;
  cycleVi: string;
  cycleEn: string;
  balance: string;
  inflow: string;
  outflow: string;
  bars: Array<{ label: string; inH: number; outH: number }>;
  rows: Array<{
    name: string;
    detailVi: string;
    detailEn: string;
    amount: string;
    positive: boolean;
  }>;
  footerNoteVi: string;
  footerNoteEn: string;
}

const PREVIEW_SCENARIOS: PreviewScenario[] = [
  {
    mode: 'GROUP',
    tabVi: 'Quỹ nhóm',
    tabEn: 'Group',
    fundNameVi: 'Du lịch Đà Nẵng 2026',
    fundNameEn: 'Da Nang Trip 2026',
    cycleVi: 'Đợt tháng 11 · 8 thành viên',
    cycleEn: 'Nov Cycle · 8 members',
    balance: '14.850.000 ₫',
    inflow: '+24.000.000 ₫',
    outflow: '-9.150.000 ₫',
    bars: [
      { label: '12/11', inH: 64, outH: 18 },
      { label: '14/11', inH: 48, outH: 32 },
      { label: '16/11', inH: 12, outH: 52 },
      { label: '18/11', inH: 34, outH: 26 },
      { label: '20/11', inH: 22, outH: 40 },
    ],
    rows: [
      {
        name: 'Minh Anh',
        detailVi: 'Đã đóng đủ quỹ đợt 1',
        detailEn: 'Paid cycle contribution',
        amount: '+3.000.000 ₫',
        positive: true,
      },
      {
        name: 'Đặt vé máy bay nhóm',
        detailVi: 'Chia đều 8 người · Đã duyệt',
        detailEn: 'Split equally (8) · Approved',
        amount: '-6.400.000 ₫',
        positive: false,
      },
      {
        name: 'Hoàng Nam',
        detailVi: 'Còn thiếu · Đã gửi link VietQR',
        detailEn: 'Pending · VietQR link sent',
        amount: '-1.500.000 ₫',
        positive: false,
      },
    ],
    footerNoteVi: 'Link tổng kết Zalo & mã VietQR sẵn sàng chia sẻ',
    footerNoteEn: 'Public summary link & VietQR ready to share',
  },
  {
    mode: 'PERSONAL',
    tabVi: 'Quỹ cá nhân',
    tabEn: 'Personal',
    fundNameVi: 'Chi tiêu & Tiết kiệm 2026',
    fundNameEn: 'Personal Budget 2026',
    cycleVi: 'Tháng 11/2026 · 3 ví & hũ quỹ',
    cycleEn: 'Nov 2026 · 3 wallets & funds',
    balance: '38.420.000 ₫',
    inflow: '+45.000.000 ₫',
    outflow: '-6.580.000 ₫',
    bars: [
      { label: '01/11', inH: 72, outH: 14 },
      { label: '05/11', inH: 8, outH: 28 },
      { label: '10/11', inH: 10, outH: 36 },
      { label: '15/11', inH: 24, outH: 20 },
      { label: '20/11', inH: 8, outH: 18 },
    ],
    rows: [
      {
        name: 'Lương tháng 11',
        detailVi: 'Tài khoản Techcombank · Định kỳ',
        detailEn: 'Bank account · Recurring',
        amount: '+42.000.000 ₫',
        positive: true,
      },
      {
        name: 'Hũ Du lịch cuối năm',
        detailVi: 'Trích tiết kiệm hàng tháng',
        detailEn: 'Monthly savings goal',
        amount: '+5.000.000 ₫',
        positive: true,
      },
      {
        name: 'Tiền nhà & điện nước',
        detailVi: 'Chi cố định tháng 11',
        detailEn: 'Fixed monthly bills',
        amount: '-6.580.000 ₫',
        positive: false,
      },
    ],
    footerNoteVi: 'Gọn nhẹ cho một người, ẩn toàn bộ mục chia nhóm',
    footerNoteEn: 'Clean single-user workspace with zero group clutter',
  },
  {
    mode: 'ORGANIZATION',
    tabVi: 'Quỹ tổ chức',
    tabEn: 'Organization',
    fundNameVi: 'Quỹ Công đoàn Văn phòng',
    fundNameEn: 'Office Treasury Fund',
    cycleVi: 'Quý 4/2026 · 42 nhân sự',
    cycleEn: 'Q4 2026 · 42 members',
    balance: '86.200.000 ₫',
    inflow: '+112.500.000 ₫',
    outflow: '-26.300.000 ₫',
    bars: [
      { label: 'T10', inH: 68, outH: 24 },
      { label: 'T11-1', inH: 44, outH: 30 },
      { label: 'T11-2', inH: 20, outH: 48 },
      { label: 'T11-3', inH: 32, outH: 18 },
      { label: 'T11-4', inH: 18, outH: 26 },
    ],
    rows: [
      {
        name: 'Tạm ứng tổ chức Year-End Party',
        detailVi: 'Phòng Nhân sự · Chờ Thủ quỹ duyệt',
        detailEn: 'HR Team · Pending approval',
        amount: '-15.000.000 ₫',
        positive: false,
      },
      {
        name: 'Thu quỹ Công đoàn Quý 4',
        detailVi: 'Khớp tự động 40/42 chuyển khoản',
        detailEn: '40/42 transfers reconciled',
        amount: '+42.000.000 ₫',
        positive: true,
      },
      {
        name: 'Hoàn ứng mua quà sinh nhật T11',
        detailVi: 'Có chứng từ · Đã ghi sổ',
        detailEn: 'Receipt attached · Recorded',
        amount: '+1.250.000 ₫',
        positive: true,
      },
    ],
    footerNoteVi: 'Phân quyền duyệt chi, theo dõi tạm ứng & xuất Excel',
    footerNoteEn: 'Approval queue, advance tracking & Excel audit exports',
  },
];

export const LandingPageView: React.FC<LandingPageViewProps> = ({
  lang,
  signingIn,
  toast,
  localFundCount = 0,
  onSignIn,
  onUseLocalMode,
  onToggleLang,
  onNavigateLegal,
}) => {
  const [previewMode, setPreviewMode] = useState<WorkspaceMode>('GROUP');
  const activeScenario =
    PREVIEW_SCENARIOS.find((s) => s.mode === previewMode) || PREVIEW_SCENARIOS[0];

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#F5F7FA] text-slate-900 flex flex-col">
        {/* TOP BAR CONTRACT: 3 clean zones (Wordmark — 4 single-line nav links — 1 primary CTA) */}
        <header className="sticky top-0 z-30 bg-white/98 lg:bg-white/92 lg:backdrop-blur-md border-b border-slate-200/90">
          <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-6 lg:gap-8">
            {/* Zone 1: Single-line Brand Wordmark */}
            <a
              href="#top"
              className="flex items-center gap-2.5 text-base font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
            >
              <img
                src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
                alt="FundHub"
                className="w-8 h-8 object-contain shrink-0"
              />
              <span>FundHub</span>
            </a>

            {/* Zone 2: 4 Concise Single-Line Text Nav Links */}
            <nav
              aria-label={lang === 'vi' ? 'Điều hướng trang chủ' : 'Landing navigation'}
              className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
            >
              <a
                href="#models"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'vi' ? 'Mô hình quỹ' : 'Fund types'}
              </a>
              <a
                href="#features"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'vi' ? 'Tính năng' : 'Features'}
              </a>
              <a
                href="#workflow"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'vi' ? 'Cách dùng' : 'How it works'}
              </a>
              <a
                href="#trust"
                className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'vi' ? 'Minh bạch' : 'Transparency'}
              </a>
            </nav>

            {/* Zone 3: Language Switcher + Primary Action */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onToggleLang}
                aria-label={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
                title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
                className="min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                <LangFlag lang={lang} className="w-[22px] h-[15px]" />
                <span className="hidden sm:inline">{lang === 'vi' ? 'Tiếng Việt' : 'English'}</span>
              </button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                disabled={signingIn}
                onClick={onSignIn}
                className="min-h-[40px] px-3.5 sm:px-4 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-xs sm:text-sm font-bold shadow-xs shadow-brand/25 transition-colors whitespace-nowrap shrink-0"
              >
                {signingIn
                  ? lang === 'vi'
                    ? 'Đang vào...'
                    : 'Signing in...'
                  : lang === 'vi'
                    ? 'Đăng nhập'
                    : 'Sign in'}
              </motion.button>
            </div>
          </div>
        </header>

        <main id="top" className="flex-1">
          {/* SECTION 1: HERO PROPOSITION + INTERACTIVE LIVE PREVIEW */}
          <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-14 sm:pt-14 sm:pb-20 lg:pt-16 lg:pb-24">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left: Value Proposition & Primary Action */}
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 space-y-6"
              >
                <p className="text-xs font-semibold text-brand tracking-tight">
                  {lang === 'vi'
                    ? 'Your Funds, One Place · Sổ quỹ minh bạch cho cá nhân, nhóm & tổ chức'
                    : 'Your Funds, One Place · Transparent fund ledger for individuals, groups & teams'}
                </p>

                <h1
                  className="font-bold text-slate-950 tracking-tight leading-[1.12] [text-wrap:balance]"
                  style={{ fontSize: 'clamp(2.15rem, 4.1vw, 3.35rem)' }}
                >
                  {lang === 'vi'
                    ? 'Một nơi duy nhất cho mọi quỹ chung, quỹ nhóm và chi tiêu.'
                    : 'One clear ledger for every personal, group, and team fund.'}
                </h1>

                <p className="text-base text-slate-600 leading-relaxed max-w-xl">
                  {lang === 'vi'
                    ? 'Ghi thu chi nhanh trong vài giây, tự động chia tiền công bằng, tạo mã VietQR riêng cho từng người và gửi link tổng kết công khai qua Zalo — rõ ràng từng đồng, không còn sót khoản.'
                    : 'Log income and expenses in seconds, split costs fairly, generate personalized VietQR codes, and share live cycle summaries — every balance stays clear and verifiable.'}
                </p>

                {/* Primary CTA + Local-First CTA */}
                <InAppBrowserNotice lang={lang} />
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-1">
                  <GoogleSignInButton
                    lang={lang}
                    variant="continue"
                    size="lg"
                    loading={signingIn}
                    loadingText={lang === 'vi' ? 'Đang kết nối Google...' : 'Connecting Google...'}
                    onClick={onSignIn}
                    className="shadow-md shadow-slate-900/10"
                  />

                  {onUseLocalMode ? (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      disabled={signingIn}
                      onClick={onUseLocalMode}
                      className="min-h-[52px] px-4 sm:px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 inline-flex items-center justify-center gap-2 transition-colors max-w-full"
                    >
                      <HardDrive className="w-4 h-4 text-brand shrink-0" />
                      <span className="truncate">
                        {localFundCount > 0
                          ? lang === 'vi'
                            ? `Mở sổ quỹ trên máy (${localFundCount})`
                            : `Open Local Funds (${localFundCount})`
                          : lang === 'vi'
                            ? 'Dùng trên máy (không cần đăng nhập)'
                            : 'Use Locally (No Sign-in)'}
                      </span>
                    </motion.button>
                  ) : (
                    <a
                      href="#models"
                      className="min-h-[52px] px-5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-800 inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <span>{lang === 'vi' ? 'So sánh 3 loại quỹ' : 'Compare 3 fund types'}</span>
                    </a>
                  )}
                </div>

                {/* Quiet Unboxed Proof Line (Zero-Pill Discipline) */}
                <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500">
                  {onUseLocalMode && (
                    <>
                      <a
                        href="#models"
                        className="font-semibold text-brand hover:underline inline-flex items-center gap-1"
                      >
                        <span>{lang === 'vi' ? 'So sánh 3 loại quỹ' : 'Compare 3 fund types'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </a>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>
                    {lang === 'vi'
                      ? 'Tự lưu trên máy hoặc đồng bộ Google'
                      : 'Save locally or sync with Google'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {lang === 'vi' ? 'Cài trực tiếp lên điện thoại (PWA)' : 'Installable mobile PWA'}
                  </span>
                </div>
              </motion.div>

              {/* Right: Interactive Live Product Showcase */}
              <motion.div
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.34, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                className="lg:col-span-6 space-y-3"
              >
                {/* Interactive Mode Switcher Tabs (Real Functional Control) */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-500">
                    {lang === 'vi' ? 'Xem trước giao diện thực tế:' : 'Interactive workspace preview:'}
                  </span>
                  <div className="inline-flex items-center p-1 rounded-xl bg-white border border-slate-200/95">
                    {PREVIEW_SCENARIOS.map((sc) => {
                      const active = sc.mode === previewMode;
                      return (
                        <button
                          key={sc.mode}
                          type="button"
                          onClick={() => setPreviewMode(sc.mode)}
                          className={`relative px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                            active ? 'text-white' : 'text-slate-600 hover:text-slate-950'
                          }`}
                        >
                          {active && (
                            <motion.span
                              layoutId="landing-preview-tab"
                              transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                              className={`absolute inset-0 rounded-lg ${
                                sc.mode === 'PERSONAL'
                                  ? 'bg-violet-600'
                                  : sc.mode === 'ORGANIZATION'
                                    ? 'bg-gradient-to-r from-[#6B431B] to-[#CE7F20]'
                                    : 'bg-brand'
                              }`}
                            />
                          )}
                          <span className="relative z-10">
                            {lang === 'vi' ? sc.tabVi : sc.tabEn}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Product Showcase Surface */}
                <div className="bg-white border border-slate-200/95 rounded-3xl p-4 sm:p-5 shadow-lg shadow-slate-900/5 overflow-hidden">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeScenario.mode}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                      className="space-y-4"
                    >
                      {/* Mini Contextual Mode Hero Card */}
                      <div
                        className={`text-white rounded-2xl p-4 sm:p-5 space-y-3 ${
                          activeScenario.mode === 'PERSONAL'
                            ? 'hero-mode-personal'
                            : activeScenario.mode === 'ORGANIZATION'
                              ? 'hero-mode-org'
                              : 'hero-mode-group'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div
                              className={`text-xs truncate ${
                                activeScenario.mode === 'ORGANIZATION'
                                  ? 'text-[#EEDFC7]'
                                  : activeScenario.mode === 'PERSONAL'
                                    ? 'text-violet-100/90'
                                    : 'text-sky-100/90'
                              }`}
                            >
                              {lang === 'vi' ? activeScenario.cycleVi : activeScenario.cycleEn}
                            </div>
                            <div className="text-base sm:text-lg font-bold tracking-tight truncate mt-0.5">
                              {lang === 'vi' ? activeScenario.fundNameVi : activeScenario.fundNameEn}
                            </div>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold shrink-0 ${
                              activeScenario.mode === 'ORGANIZATION'
                                ? 'bg-[#607938]/90 border-[#EEDFC7]/35 text-white'
                                : 'bg-white/14 border-white/25 text-white'
                            }`}
                          >
                            <ShieldCheck
                              className={`w-3.5 h-3.5 shrink-0 ${
                                activeScenario.mode === 'ORGANIZATION' ? 'text-[#EEDFC7]' : 'text-emerald-300'
                              }`}
                            />
                            <span>{lang === 'vi' ? 'Số liệu khớp 100%' : 'Balanced 100%'}</span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                          <div>
                            <div
                              className={`text-[11px] ${
                                activeScenario.mode === 'ORGANIZATION'
                                  ? 'text-[#EEDFC7]'
                                  : activeScenario.mode === 'PERSONAL'
                                    ? 'text-violet-100/90'
                                    : 'text-sky-100/90'
                              }`}
                            >
                              {lang === 'vi' ? 'Số dư hiện tại' : 'Current balance'}
                            </div>
                            <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight mt-0.5">
                              {activeScenario.balance}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                activeScenario.mode === 'ORGANIZATION' ? 'text-[#CFE69A]' : 'text-emerald-300'
                              }`}
                            >
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                              {activeScenario.inflow}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                activeScenario.mode === 'ORGANIZATION' ? 'text-[#EEDFC7]' : 'text-white/90'
                              }`}
                            >
                              <ArrowUpRight className="w-3.5 h-3.5" />
                              {activeScenario.outflow}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Mini Cashflow Bars + Recent Activity Split */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-stretch">
                        {/* Mini Cashflow Chart */}
                        <div className="sm:col-span-5 flex flex-col justify-between pt-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-900">
                              {lang === 'vi' ? 'Nhịp thu chi' : 'Cashflow'}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {lang === 'vi' ? 'Thu / Chi' : 'In / Out'}
                            </span>
                          </div>
                          <div className="flex items-end justify-between gap-2 h-24 pt-3 pb-1">
                            {activeScenario.bars.map((b, i) => (
                              <div key={b.label} className="flex-1 flex flex-col items-center gap-1.5">
                                <div className="w-full h-[68px] flex items-end justify-center gap-1">
                                  <motion.div
                                    initial={{ scaleY: 0 }}
                                    animate={{ scaleY: 1 }}
                                    transition={{ duration: 0.28, delay: i * 0.04, ease: [0.22, 1, 0.36, 1] }}
                                    style={{ height: `${b.inH}px`, transformOrigin: 'bottom' }}
                                    className={`w-2 rounded-t ${
                                      activeScenario.mode === 'ORGANIZATION' ? 'bg-[#607938]' : 'bg-emerald-600'
                                    }`}
                                  />
                                  <motion.div
                                    initial={{ scaleY: 0 }}
                                    animate={{ scaleY: 1 }}
                                    transition={{ duration: 0.3, delay: i * 0.04 + 0.03, ease: [0.22, 1, 0.36, 1] }}
                                    style={{ height: `${b.outH}px`, transformOrigin: 'bottom' }}
                                    className={`w-2 rounded-t ${
                                      activeScenario.mode === 'PERSONAL'
                                        ? 'bg-violet-600'
                                        : activeScenario.mode === 'ORGANIZATION'
                                          ? 'bg-[#CE7F20]'
                                          : 'bg-brand'
                                    }`}
                                  />
                                </div>
                                <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                  {b.label}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>

                        {/* Mini Activity Ledger */}
                        <div className="sm:col-span-7 sm:border-l sm:border-slate-100 sm:pl-4 divide-y divide-slate-100">
                          {activeScenario.rows.map((row) => (
                            <div
                              key={row.name}
                              className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-900 truncate">
                                  {row.name}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {lang === 'vi' ? row.detailVi : row.detailEn}
                                </div>
                              </div>
                              <div
                                className={`text-xs font-mono font-semibold tabular-nums shrink-0 ${
                                  row.positive
                                    ? activeScenario.mode === 'ORGANIZATION'
                                      ? 'text-[#607938]'
                                      : 'text-emerald-700'
                                    : 'text-slate-900'
                                }`}
                              >
                                {row.amount}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Quiet Footer Bar */}
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="truncate">
                          {lang === 'vi' ? activeScenario.footerNoteVi : activeScenario.footerNoteEn}
                        </span>
                        <button
                          type="button"
                          onClick={onSignIn}
                          className={`font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors ${
                            activeScenario.mode === 'PERSONAL'
                              ? 'text-violet-600 hover:text-violet-700'
                              : activeScenario.mode === 'ORGANIZATION'
                                ? 'text-[#9A5B1A] hover:text-[#533416]'
                                : 'text-brand hover:text-brand-hover'
                          }`}
                        >
                          <span>{lang === 'vi' ? 'Tạo quỹ này' : 'Use this setup'}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            </div>
          </section>

          {/* SECTION 2: 3 CLEAR FUND MODELS (Directly answers "what fund type should I choose?") */}
          <section id="models" className="border-t border-slate-200/80 bg-white py-16 sm:py-20">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
              <div className="max-w-2xl space-y-2.5">
                <p className="text-xs font-semibold text-brand">
                  {lang === 'vi' ? 'Ba mô hình chuyên biệt' : 'Three purpose-built fund models'}
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight [text-wrap:balance]">
                  {lang === 'vi'
                    ? 'Từ chi tiêu cá nhân đến quỹ công đoàn — giao diện tự gọn theo đúng nhu cầu.'
                    : 'From personal spending to company treasuries — each fund adapts to your workflow.'}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {lang === 'vi'
                    ? 'Không nhồi nhét tính năng thừa. Khi bạn chọn loại quỹ, FundHub tự động bật đúng công cụ cần thiết và ẩn đi những phần rườm rà.'
                    : 'No bloated menus. Pick the fund type you need and FundHub shows only the tools that belong there.'}
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {[
                  {
                    num: '01',
                    mode: 'GROUP' as WorkspaceMode,
                    icon: <Users className="w-5 h-5" />,
                    iconCls: 'bg-sky-50 text-[#0080EE] border-sky-200/80',
                    title: lang === 'vi' ? 'Quỹ nhóm & Gia đình' : 'Group & Family Fund',
                    meta:
                      lang === 'vi'
                        ? 'Phổ biến nhất · Quỹ lớp, Nhóm đi chơi, Đội bóng, Gia đình'
                        : 'Most popular · Trips, Sports clubs, Classes, Families',
                    desc:
                      lang === 'vi'
                        ? 'Chia chi phí theo đầu người hoặc nhóm hộ gia đình, tạo mã VietQR tự điền số tiền cho từng thành viên và chốt sổ cuối kỳ rõ ràng.'
                        : 'Split expenses equally or by household sub-group, generate member VietQR payment codes, and settle up cleanly at cycle close.',
                    points:
                      lang === 'vi'
                        ? [
                            'Gửi link tổng kết Zalo — thành viên xem ngay không cần đăng nhập',
                            'Tự tính chính xác ai cần đóng thêm, ai được hoàn tiền',
                            'Theo dõi tiến độ đóng quỹ của từng người',
                          ]
                        : [
                            'Share public summary links — zero login required to view',
                            'Automatic net balance calculation per member',
                            'Track paid, partial, and unpaid contributions live',
                          ],
                  },
                  {
                    num: '02',
                    mode: 'PERSONAL' as WorkspaceMode,
                    icon: <Wallet className="w-5 h-5" />,
                    iconCls: 'bg-violet-50 text-violet-600 border-violet-200/80',
                    title: lang === 'vi' ? 'Quỹ cá nhân' : 'Personal Fund',
                    meta:
                      lang === 'vi'
                        ? 'Riêng tư · Chi tiêu hàng tháng, Hũ tiết kiệm, Dự án cá nhân'
                        : 'Private · Monthly budget, Savings jars, Side projects',
                    desc:
                      lang === 'vi'
                        ? 'Quản lý nhiều ví tiền mặt, tài khoản ngân hàng và hũ quỹ mục tiêu của riêng bạn trên một màn hình tinh gọn.'
                        : 'Track multiple cash wallets, bank accounts, and dedicated savings goals in a clean, distraction-free ledger.',
                    points:
                      lang === 'vi'
                        ? [
                            'Ẩn toàn bộ mục chia nhóm và công nợ không cần thiết',
                            'Lên lịch thu chi định kỳ (tiền nhà, lương, tiết kiệm)',
                            'Bật Chế độ riêng tư 1 chạm để che số tiền nơi đông người',
                          ]
                        : [
                            'Group splitting and member tabs stay cleanly hidden',
                            'Automate recurring bills, salary, and monthly savings',
                            'One-tap Privacy Mode masks balances in public',
                          ],
                  },
                  {
                    num: '03',
                    mode: 'ORGANIZATION' as WorkspaceMode,
                    icon: <Building2 className="w-5 h-5" />,
                    iconCls: 'bg-amber-50 text-amber-700 border-amber-200/80',
                    title: lang === 'vi' ? 'Quỹ tổ chức & Công ty' : 'Organization & Company Fund',
                    meta:
                      lang === 'vi'
                        ? 'Chặt chẽ · Quỹ công đoàn, Văn phòng, CLB lớn, Dự án'
                        : 'Structured · Office fund, Unions, Large clubs, Projects',
                    desc:
                      lang === 'vi'
                        ? 'Vận hành tài chính minh bạch với quy trình duyệt phiếu chi, theo dõi tạm ứng – hoàn ứng theo phòng ban và xuất sao kê kế toán.'
                        : 'Run disciplined treasury operations with expense approval queues, advance tracking by department, and audit-ready exports.',
                    points:
                      lang === 'vi'
                        ? [
                            'Phân quyền Chủ quỹ, Thủ quỹ và Thành viên rõ ràng',
                            'Phiếu chi chờ duyệt & theo dõi các khoản tạm ứng chưa hoàn',
                            'Xuất bảng kê Excel/PDF đầy đủ lịch sử hoạt động',
                          ]
                        : [
                            'Role-based permissions for owners, treasurers, and staff',
                            'Built-in approval workflow & open advance tracking',
                            'Export structured Excel and PDF audit bundles',
                          ],
                  },
                ].map((item) => (
                  <div
                    key={item.num}
                    className="rounded-2xl border border-slate-200/95 bg-[#FAFBFD] p-6 flex flex-col justify-between gap-6"
                  >
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <span
                          className={`w-10 h-10 rounded-xl border flex items-center justify-center ${item.iconCls}`}
                        >
                          {item.icon}
                        </span>
                        <span className="text-xs font-mono font-semibold text-slate-400">
                          {item.num}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <h3 className="text-lg font-bold text-slate-950 tracking-tight">
                          {item.title}
                        </h3>
                        <p className="text-xs font-medium text-slate-500">{item.meta}</p>
                      </div>

                      <p className="text-sm text-slate-600 leading-relaxed">{item.desc}</p>

                      <ul className="space-y-2 pt-1 border-t border-slate-200/70">
                        {item.points.map((pt) => (
                          <li key={pt} className="flex items-start gap-2 text-xs text-slate-700 leading-relaxed">
                            <Check className="w-3.5 h-3.5 text-brand shrink-0 mt-0.5" />
                            <span>{pt}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPreviewMode(item.mode);
                        document.getElementById('top')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="text-xs font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1.5 w-fit transition-colors"
                    >
                      <span>{lang === 'vi' ? 'Xem trước mô hình này' : 'Preview this model'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* SECTION 3: ASYMMETRIC BENTO CAPABILITIES (Real Mechanisms, No Generic Clones) */}
          <section id="features" className="border-t border-slate-200/80 py-16 sm:py-20">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-10">
              <div className="max-w-2xl space-y-2.5">
                <p className="text-xs font-semibold text-brand">
                  {lang === 'vi' ? 'Thiết kế cho thói quen sử dụng tại Việt Nam' : 'Built for real everyday workflows'}
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-950 tracking-tight [text-wrap:balance]">
                  {lang === 'vi'
                    ? 'Nhanh cho thủ quỹ, rõ ràng cho mọi thành viên.'
                    : 'Fast for treasurers, crystal clear for every member.'}
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Marquee Card 1: VietQR & Public Zalo Share (7 cols) */}
                <div className="lg:col-span-7 bg-white border border-slate-200/95 rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5 max-w-lg">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                      <QrCode className="w-4 h-4 text-brand" />
                      <span>{lang === 'vi' ? 'Thu quỹ & Chia sẻ Zalo' : 'VietQR & Public Sharing'}</span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-950 tracking-tight">
                      {lang === 'vi'
                        ? 'Gửi 1 tin nhắn Zalo, ai thiếu bao nhiêu quét mã chuyển đúng bấy nhiêu.'
                        : 'One link shows everyone their balance and ready-to-scan VietQR.'}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'vi'
                        ? 'Tạo mẫu tin nhắn nhắc đóng quỹ hoặc tổng kết kỳ chỉ với một chạm. Thành viên mở link là thấy ngay bảng thu chi công khai và mã VietQR đã điền sẵn số tiền lẫn nội dung chuyển khoản.'
                        : 'Copy ready-made reminder messages or publish a read-only cycle page where members can verify every receipt and scan a pre-filled VietQR code without creating an account.'}
                    </p>
                  </div>

                  {/* Visual Proof Strip (Clean Hairline Structure) */}
                  <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {lang === 'vi' ? 'Không cần đăng nhập' : 'Zero login to view'}
                      </div>
                      <div className="text-slate-500">
                        {lang === 'vi' ? 'Thành viên xem ngay trên trình duyệt Zalo' : 'Opens cleanly inside chat browsers'}
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {lang === 'vi' ? 'Chuẩn VietQR 40+ ngân hàng' : '40+ Vietnamese banks'}
                      </div>
                      <div className="text-slate-500">
                        {lang === 'vi' ? 'Tự điền sẵn số tiền & mã người đóng' : 'Pre-filled amount & reference memo'}
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {lang === 'vi' ? 'Đối soát sao kê nhanh' : 'Fast reconciliation'}
                      </div>
                      <div className="text-slate-500">
                        {lang === 'vi' ? 'Gợi ý khớp giao dịch chuyển khoản tự động' : 'Matches incoming transfers cleanly'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Focused Card 2: Quick Entry + Voice Mic (5 cols) */}
                <div className="lg:col-span-5 bg-white border border-slate-200/95 rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                      <Mic className="w-4 h-4 text-brand" />
                      <span>{lang === 'vi' ? 'Ghi nhanh & Giọng nói' : 'Quick Entry & Voice'}</span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-950 tracking-tight">
                      {lang === 'vi'
                        ? 'Nói hoặc gõ tự nhiên, tự tách số tiền trong 3 giây.'
                        : 'Speak or type naturally — parsed in 3 seconds.'}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'vi'
                        ? 'Vừa thanh toán xong chỉ cần bấm micro trên điện thoại và đọc "Ăn tối 1tr2" hay "Thu quỹ Nam 500k", hệ thống tự điền số tiền, loại thu/chi và ghi chú.'
                        : 'Tap the mic button right from the bottom bar and speak naturally — amounts like "500k" or "1.2m" and income/expense direction are parsed immediately.'}
                    </p>
                  </div>

                  {/* Clean Example Strip */}
                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[11px] text-slate-400">
                        {lang === 'vi' ? 'Ví dụ nhập nhanh' : 'Example quick input'}
                      </div>
                      <div className="text-xs font-mono font-semibold text-slate-800 truncate mt-0.5">
                        {lang === 'vi' ? '“Cà phê nhóm 240k” → Chi 240.000 ₫' : '“Team coffee 240k” → Expense 240,000 ₫'}
                      </div>
                    </div>
                    <span className="w-9 h-9 rounded-full bg-brand text-white flex items-center justify-center shrink-0">
                      <Mic className="w-4 h-4" />
                    </span>
                  </div>
                </div>

                {/* Focused Card 3: Privacy Mode & PWA Offline (5 cols) */}
                <div className="lg:col-span-5 bg-white border border-slate-200/95 rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                      <EyeOff className="w-4 h-4 text-brand" />
                      <span>{lang === 'vi' ? 'Riêng tư & Đa thiết bị' : 'Privacy & Cross-Device'}</span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-950 tracking-tight">
                      {lang === 'vi'
                        ? 'Ẩn số liệu 1 chạm, dùng mượt cả khi mất sóng.'
                        : 'One-tap privacy mask and full offline resilience.'}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'vi'
                        ? 'Mở sổ quỹ ở quán cà phê hay khi chia sẻ màn hình? Bật Chế độ riêng tư để che ngay mọi con số, số tài khoản và mã QR. Dữ liệu vẫn ghi được khi đi du lịch mất mạng và tự đồng bộ lại sau.'
                        : 'Reviewing budgets in public or on a call? Toggle Privacy Mode to mask all figures and bank numbers immediately. Transactions logged offline sync automatically when back online.'}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-center gap-4 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <Smartphone className="w-4 h-4 text-slate-500" />
                      <span>iOS · Android · Desktop</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className="font-mono text-slate-500">Alt + P</span>
                  </div>
                </div>

                {/* Marquee Card 4: Tamper-Proof Ledger & Settlement (7 cols) */}
                <div className="lg:col-span-7 bg-white border border-slate-200/95 rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6">
                  <div className="space-y-2.5 max-w-lg">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                      <ShieldCheck className="w-4 h-4 text-brand" />
                      <span>{lang === 'vi' ? 'Sổ sách minh bạch & Xuất báo cáo' : 'Immutable Ledger & Exports'}</span>
                    </div>
                    <h3 className="text-xl font-bold text-slate-950 tracking-tight">
                      {lang === 'vi'
                        ? 'Lịch sử không thể sửa xóa ngầm — chốt kỳ & xuất Excel trong tích tắc.'
                        : 'Tamper-proof history with instant cycle settlement and Excel exports.'}
                    </h3>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      {lang === 'vi'
                        ? 'Giao dịch đã xác nhận luôn được bảo toàn nguyên vẹn; mọi điều chỉnh hay hoàn tiền đều lưu vết rõ ràng kèm người thực hiện. Cuối kỳ chỉ cần 1 bấm để chốt sổ, chuyển số dư sang kỳ mới và xuất bảng kê Excel/PDF.'
                        : 'Approved transactions cannot be silently altered or erased; corrections always create linked refund or adjustment entries. Close cycles, roll over balances, and export Excel or PDF reports in one click.'}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div className="flex items-center gap-2 font-semibold text-slate-800">
                      <FileSpreadsheet className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>{lang === 'vi' ? 'Xuất Excel & PDF' : 'Excel & PDF exports'}</span>
                    </div>
                    <div className="flex items-center gap-2 font-semibold text-slate-800">
                      <Share2 className="w-4 h-4 text-brand shrink-0" />
                      <span>{lang === 'vi' ? 'Chuyển dư sang kỳ mới' : 'Cycle rollover'}</span>
                    </div>
                    <div className="flex items-center gap-2 font-semibold text-slate-800">
                      <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" />
                      <span>{lang === 'vi' ? 'Lưu vết mọi thay đổi' : 'Full activity trail'}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* SECTION 4: 3 SIMPLE STEPS + CONVERSION BAND */}
          <section id="workflow" className="border-t border-slate-200/80 bg-white py-16 sm:py-20">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-14">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {[
                  {
                    step: '01.',
                    title:
                      lang === 'vi'
                        ? 'Dùng ngay trên máy hoặc đăng nhập Google'
                        : 'Use locally or sign in with Google',
                    desc:
                      lang === 'vi'
                        ? 'Lưu sổ quỹ ngay trên máy không cần tài khoản; khi muốn đồng bộ sang thiết bị khác hoặc chia sẻ link Zalo chỉ cần đăng nhập Google.'
                        : 'Start right on this device with zero sign-up; sign in with Google anytime to sync across devices and share live Zalo links.',
                  },
                  {
                    step: '02.',
                    title: lang === 'vi' ? 'Tạo quỹ trong 30 giây' : 'Create a fund in 30 seconds',
                    desc:
                      lang === 'vi'
                        ? 'Chọn Quỹ nhóm, Quỹ cá nhân hoặc Quỹ tổ chức, đặt tên quỹ và thêm thành viên nếu cần.'
                        : 'Choose Group, Personal, or Organization mode, name your fund, and invite members.',
                  },
                  {
                    step: '03.',
                    title: lang === 'vi' ? 'Ghi thu chi & chia sẻ công khai' : 'Track and share live',
                    desc:
                      lang === 'vi'
                        ? 'Ghi nhanh các khoản thu chi mỗi ngày, tạo mã VietQR thu quỹ và gửi tổng kết cho cả nhóm.'
                        : 'Record daily entries, send VietQR collection requests, and share transparent summaries.',
                  },
                ].map((s) => (
                  <div key={s.step} className="space-y-2">
                    <div className="text-sm font-mono font-bold text-brand">{s.step}</div>
                    <h3 className="text-base font-bold text-slate-950">{s.title}</h3>
                    <p className="text-sm text-slate-600 leading-relaxed">{s.desc}</p>
                  </div>
                ))}
              </div>

              {/* Conversion Anchor Band */}
              <div
                id="trust"
                className="hero-obsidian text-white rounded-3xl p-6 sm:p-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6 lg:gap-8 overflow-hidden"
              >
                <div className="space-y-3 max-w-xl min-w-0">
                  <p className="text-xs font-semibold text-sky-300">
                    {lang === 'vi' ? 'Minh bạch · Miễn phí · An toàn dữ liệu' : 'Transparent · Free · Secure'}
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight leading-tight [text-wrap:balance]">
                    {lang === 'vi'
                      ? 'Sẵn sàng gom mọi quỹ về một chỗ rõ ràng?'
                      : 'Ready to bring all your funds into one clear place?'}
                  </h2>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    {lang === 'vi'
                      ? 'Dữ liệu thuộc toàn quyền của bạn — tự lưu trên máy hoặc đồng bộ Google, sao lưu JSON và xuất bảng kê Excel bất cứ lúc nào.'
                      : 'Your data stays yours — save locally or sync with Google, back up JSON, or export Excel reports whenever you want.'}
                  </p>
                </div>

                <div className="flex flex-col gap-3 shrink-0">
                  <InAppBrowserNotice lang={lang} tone="dark" className="lg:max-w-md" />
                  <div className="flex flex-col sm:flex-row sm:flex-wrap lg:flex-nowrap items-stretch sm:items-center gap-3">
                    <GoogleSignInButton
                      lang={lang}
                      variant="signin"
                      size="lg"
                      loading={signingIn}
                      onClick={onSignIn}
                      className="shadow-md shadow-black/20 border-white/90"
                    />
                    {onUseLocalMode && (
                      <button
                        type="button"
                        disabled={signingIn}
                        onClick={onUseLocalMode}
                        className="min-h-[52px] px-5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/15 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <HardDrive className="w-4 h-4 shrink-0" />
                        <span>
                          {localFundCount > 0
                            ? lang === 'vi'
                              ? `Mở sổ quỹ trên máy (${localFundCount})`
                              : `Open Local Funds (${localFundCount})`
                            : lang === 'vi'
                              ? 'Dùng ngay trên máy'
                              : 'Use Locally'}
                        </span>
                      </button>
                    )}
                    <PWAInstallButton lang={lang} className="min-h-[52px] px-5 text-sm" />
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* QUIET FOOTER */}
        <footer className="border-t border-slate-200/90 bg-white">
          <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
                alt="FundHub"
                className="w-5 h-5 object-contain"
              />
              <span className="font-bold text-slate-800">FundHub</span>
              <span aria-hidden="true">·</span>
              <span>© 2026 All rights reserved.</span>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-5">
              <a
                href="/privacy/"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal('/privacy/');
                }}
                className="hover:text-slate-950 transition-colors"
              >
                {lang === 'vi' ? 'Chính sách bảo mật' : 'Privacy Policy'}
              </a>
              <a
                href="/terms/"
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal('/terms/');
                }}
                className="hover:text-slate-950 transition-colors"
              >
                {lang === 'vi' ? 'Điều khoản dịch vụ' : 'Terms of Service'}
              </a>
              <button
                type="button"
                onClick={onToggleLang}
                aria-label={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
                title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
                className="inline-flex items-center gap-1.5 font-semibold text-slate-700 hover:text-slate-950 transition-colors"
              >
                <LangFlag lang={lang} className="w-4 h-3" />
                <span>{lang === 'vi' ? 'Tiếng Việt' : 'English'}</span>
              </button>
            </div>
          </div>
        </footer>

        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs font-medium px-4 py-2.5 rounded-xl shadow-lg"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};
