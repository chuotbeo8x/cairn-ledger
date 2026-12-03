import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import {
  BookOpen,
  Building2,
  Calendar,
  CalendarClock,
  ChevronRight,
  Database,
  Eye,
  EyeOff,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LogOut,
  Menu,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Settings,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
  Wifi,
  X,
} from 'lucide-react';
import { ActiveNavTab, Cycle, Lang, Workspace, WorkspaceMode } from '../types/ledger.ts';
import { maskEmailAddress } from '../core/ledgerMath.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { LangFlag } from './LangFlag.tsx';
import type { SettingsSubTab } from '../views/SettingsProfileView.tsx';

export interface NavItemDescriptor {
  id: ActiveNavTab;
  label: string;
  icon: React.ReactNode;
  badge?: number;
}

interface MobileNavAndMenuProps {
  activeWorkspace: Workspace | undefined;
  cycles: Cycle[];
  activeCycle: Cycle | undefined;
  activeTab: ActiveNavTab;
  navItems: NavItemDescriptor[];
  menuOpen: boolean;
  lang: Lang;
  privacyMode: boolean;
  advancedMode: boolean;
  simulatedOffline: boolean;
  userDisplayName: string;
  userEmail: string;
  userAvatarUrl?: string;
  onSetMenuOpen: (open: boolean) => void;
  onNavigateTab: (tab: ActiveNavTab) => void;
  onPreloadTab: (tab: ActiveNavTab) => void;
  onSelectCycle: (cycleId: string) => void;
  onViewAllWorkspaces: () => void;
  onOpenCreateWorkspace: () => void;
  onOpenImportDb: () => void;
  onOpenShareSheet: () => void;
  onOpenSettings: (subTab: SettingsSubTab) => void;
  onTogglePrivacyMode: () => void;
  onToggleLang: () => void;
  onExitSimulatedOffline: () => void;
  onSignOut: () => void;
}

function ModeBadgeIcon({ mode, className = 'w-4 h-4' }: { mode: WorkspaceMode; className?: string }) {
  if (mode === 'PERSONAL') return <Wallet className={className} />;
  if (mode === 'ORGANIZATION') return <Building2 className={className} />;
  return <Users className={className} />;
}

function modeIconTileClass(mode: WorkspaceMode): string {
  if (mode === 'PERSONAL') return 'bg-violet-50 text-violet-600 border-violet-200/80';
  if (mode === 'ORGANIZATION') return 'bg-amber-50 text-amber-700 border-amber-200/80';
  return 'bg-sky-50 text-[#0080EE] border-sky-200/80';
}

function modeLabel(mode: WorkspaceMode, lang: Lang): string {
  if (mode === 'PERSONAL') return lang === 'vi' ? 'Quỹ cá nhân' : 'Personal';
  if (mode === 'ORGANIZATION') return lang === 'vi' ? 'Quỹ tổ chức' : 'Organization';
  return lang === 'vi' ? 'Quỹ nhóm' : 'Group';
}

interface MenuItemMeta {
  id: ActiveNavTab;
  group: 'core' | 'group_ops' | 'system';
  icon: React.ReactNode;
  iconBg: string;
  subVi: string;
  subEn: string;
}

const MENU_META: Record<ActiveNavTab, MenuItemMeta> = {
  overview: {
    id: 'overview',
    group: 'core',
    icon: <LayoutDashboard className="w-4 h-4" />,
    iconBg: 'bg-sky-50 text-[#0080EE]',
    subVi: 'Số dư, biểu đồ & tiến độ kỳ này',
    subEn: 'Balance, cashflow & cycle summary',
  },
  ledger: {
    id: 'ledger',
    group: 'core',
    icon: <BookOpen className="w-4 h-4" />,
    iconBg: 'bg-blue-50 text-blue-600',
    subVi: 'Lịch sử thu chi & lọc giao dịch',
    subEn: 'All income & expense history',
  },
  funds: {
    id: 'funds',
    group: 'core',
    icon: <Wallet className="w-4 h-4" />,
    iconBg: 'bg-indigo-50 text-indigo-600',
    subVi: 'Hũ quỹ con, ví tiền mặt & ngân hàng',
    subEn: 'Sub-funds, cash wallets & bank accounts',
  },
  cycles: {
    id: 'cycles',
    group: 'core',
    icon: <Calendar className="w-4 h-4" />,
    iconBg: 'bg-sky-50 text-sky-700',
    subVi: 'Xem danh sách & chuyển đổi giữa các kỳ quỹ',
    subEn: 'Browse history & switch between cycles',
  },
  recurring: {
    id: 'recurring',
    group: 'core',
    icon: <CalendarClock className="w-4 h-4" />,
    iconBg: 'bg-violet-50 text-violet-600',
    subVi: 'Lịch đóng quỹ & khoản chi cố định',
    subEn: 'Scheduled contributions & bills',
  },
  members: {
    id: 'members',
    group: 'group_ops',
    icon: <Users className="w-4 h-4" />,
    iconBg: 'bg-teal-50 text-teal-700',
    subVi: 'Danh sách thành viên, nhóm nhỏ & công nợ',
    subEn: 'Members, sub-groups & individual balances',
  },
  collections: {
    id: 'collections',
    group: 'group_ops',
    icon: <Landmark className="w-4 h-4" />,
    iconBg: 'bg-emerald-50 text-emerald-700',
    subVi: 'Tạo đợt thu VietQR & khớp sao kê',
    subEn: 'VietQR collections & statement matching',
  },
  settlement: {
    id: 'settlement',
    group: 'group_ops',
    icon: <Repeat className="w-4 h-4" />,
    iconBg: 'bg-cyan-50 text-cyan-700',
    subVi: 'Chốt sổ cuối kỳ, chia dư nợ & mở kỳ mới',
    subEn: 'Close cycle, settle balances & rollover',
  },
  governance: {
    id: 'governance',
    group: 'group_ops',
    icon: <ShieldCheck className="w-4 h-4" />,
    iconBg: 'bg-amber-50 text-amber-700',
    subVi: 'Duyệt phiếu chi chờ & quản lý tạm ứng',
    subEn: 'Expense approvals & advance requests',
  },
  audit: {
    id: 'audit',
    group: 'system',
    icon: <Receipt className="w-4 h-4" />,
    iconBg: 'bg-slate-100 text-slate-700',
    subVi: 'Xuất bảng kê Excel/PDF & lịch sử sổ quỹ',
    subEn: 'Excel/PDF exports & activity log',
  },
  offline: {
    id: 'offline',
    group: 'system',
    icon: <Database className="w-4 h-4" />,
    iconBg: 'bg-orange-50 text-orange-700',
    subVi: 'Hàng đợi giao dịch khi ngoại tuyến',
    subEn: 'Offline queued transactions',
  },
  settings: {
    id: 'settings',
    group: 'system',
    icon: <Settings className="w-4 h-4" />,
    iconBg: 'bg-slate-100 text-slate-700',
    subVi: 'Cấu hình quỹ, VietQR & quyền riêng tư',
    subEn: 'Fund config, VietQR & privacy settings',
  },
};

export const MobileNavAndMenu: React.FC<MobileNavAndMenuProps> = ({
  activeWorkspace,
  cycles,
  activeCycle,
  activeTab,
  navItems,
  menuOpen,
  lang,
  privacyMode,
  advancedMode,
  simulatedOffline,
  userDisplayName,
  userEmail,
  userAvatarUrl = '',
  onSetMenuOpen,
  onNavigateTab,
  onPreloadTab,
  onSelectCycle,
  onViewAllWorkspaces,
  onOpenCreateWorkspace,
  onOpenImportDb,
  onOpenShareSheet,
  onOpenSettings,
  onTogglePrivacyMode,
  onToggleLang,
  onExitSimulatedOffline,
  onSignOut,
}) => {
  const dragControls = useDragControls();
  const [failedAvatarUrl, setFailedAvatarUrl] = useState('');
  const showAvatarImg = Boolean(userAvatarUrl) && failedAvatarUrl !== userAvatarUrl;
  const isPersonal = activeWorkspace?.mode === 'PERSONAL';
  const thirdTabId: ActiveNavTab = isPersonal ? 'funds' : 'members';

  // Badge count for items tucked inside Menu (not directly on bottom bar)
  const menuBadgeCount = useMemo(() => {
    if (!activeWorkspace) return 0;
    const directTabs: ActiveNavTab[] = ['overview', 'ledger', thirdTabId];
    return navItems
      .filter((item) => !directTabs.includes(item.id))
      .reduce((sum, item) => sum + (item.badge || 0), 0);
  }, [activeWorkspace, navItems, thirdTabId]);

  const isMenuTabActive =
    Boolean(activeWorkspace) &&
    activeTab !== 'overview' &&
    activeTab !== 'ledger' &&
    activeTab !== thirdTabId;

  const groupedSections = useMemo(() => {
    const core = navItems.filter((n) => MENU_META[n.id]?.group === 'core');
    const groupOps = navItems.filter((n) => MENU_META[n.id]?.group === 'group_ops');
    const system = navItems.filter((n) => MENU_META[n.id]?.group === 'system');
    return [
      {
        key: 'core',
        title: lang === 'vi' ? 'Quản lý & Ghi chép' : 'Core & Tracking',
        items: core,
      },
      {
        key: 'group_ops',
        title: lang === 'vi' ? 'Thành viên & Thu quỹ' : 'Members & Collections',
        items: groupOps,
      },
      {
        key: 'system',
        title: lang === 'vi' ? 'Báo cáo & Hệ thống' : 'Reports & Settings',
        items: system,
      },
    ].filter((s) => s.items.length > 0);
  }, [navItems, lang]);

  const initials = useMemo(() => {
    const cleaned = userDisplayName.trim();
    if (!cleaned) return 'U';
    const parts = cleaned.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return cleaned.slice(0, 2).toUpperCase();
  }, [userDisplayName]);

  const handleSelectNav = (tab: ActiveNavTab) => {
    if (tab === 'settings') {
      onOpenSettings(activeWorkspace ? 'workspace_settings' : 'personal_profile');
    } else {
      onNavigateTab(tab);
    }
    onSetMenuOpen(false);
  };

  return (
    <>
      {/* FIXED MOBILE BOTTOM TAB BAR (< lg) */}
      <nav
        aria-label={lang === 'vi' ? 'Điều hướng chính' : 'Primary Navigation'}
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/95 shadow-[0_-4px_20px_-6px_rgba(15,23,42,0.1)] pb-safe"
      >
        {activeWorkspace ? (
          <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
            {/* Tab 1: Overview */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => onNavigateTab('overview')}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                activeTab === 'overview' ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {activeTab === 'overview' && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-9 h-[3px] rounded-full bg-brand"
                />
              )}
              <motion.span
                animate={{ scale: activeTab === 'overview' ? 1.08 : 1, y: activeTab === 'overview' ? -1 : 0 }}
                transition={{ type: 'spring', stiffness: 480, damping: 28 }}
              >
                <LayoutDashboard className="w-5 h-5" />
              </motion.span>
              <span className="leading-none mt-0.5">{lang === 'vi' ? 'Tổng quan' : 'Overview'}</span>
            </motion.button>

            {/* Tab 2: Ledger */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => onNavigateTab('ledger')}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                activeTab === 'ledger' ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {activeTab === 'ledger' && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-9 h-[3px] rounded-full bg-brand"
                />
              )}
              <motion.span
                animate={{ scale: activeTab === 'ledger' ? 1.08 : 1, y: activeTab === 'ledger' ? -1 : 0 }}
                transition={{ type: 'spring', stiffness: 480, damping: 28 }}
              >
                <BookOpen className="w-5 h-5" />
              </motion.span>
              <span className="leading-none mt-0.5">{lang === 'vi' ? 'Thu chi' : 'Ledger'}</span>
            </motion.button>

            {/* Tab 3: Members (Group/Org) or Funds & Wallets (Personal) */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onTouchStart={() => onPreloadTab(thirdTabId)}
              onClick={() => onNavigateTab(thirdTabId)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                activeTab === thirdTabId ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {activeTab === thirdTabId && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-9 h-[3px] rounded-full bg-brand"
                />
              )}
              <motion.span
                animate={{ scale: activeTab === thirdTabId ? 1.08 : 1, y: activeTab === thirdTabId ? -1 : 0 }}
                transition={{ type: 'spring', stiffness: 480, damping: 28 }}
              >
                {isPersonal ? <Wallet className="w-5 h-5" /> : <Users className="w-5 h-5" />}
              </motion.span>
              <span className="leading-none mt-0.5">
                {isPersonal
                  ? lang === 'vi'
                    ? 'Quỹ & Ví'
                    : 'Wallets'
                  : lang === 'vi'
                    ? 'Thành viên'
                    : 'Members'}
              </span>
            </motion.button>

            {/* Tab 4: Menu Drawer */}
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => onSetMenuOpen(true)}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors ${
                isMenuTabActive || menuOpen ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {isMenuTabActive && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-9 h-[3px] rounded-full bg-brand"
                />
              )}
              <motion.span
                animate={{ scale: menuOpen ? 1.08 : 1, rotate: menuOpen ? 90 : 0 }}
                transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                className="relative"
              >
                <Menu className="w-5 h-5" />
                <AnimatePresence>
                  {menuBadgeCount > 0 && (
                    <motion.span
                      initial={{ scale: 0 }}
                      animate={{ scale: 1 }}
                      exit={{ scale: 0 }}
                      transition={{ type: 'spring', stiffness: 500, damping: 24 }}
                      className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-xs"
                    >
                      {menuBadgeCount > 9 ? '9+' : menuBadgeCount}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.span>
              <span className="leading-none mt-0.5">{lang === 'vi' ? 'Menu' : 'Menu'}</span>
            </motion.button>
          </div>
        ) : (
          <div className="grid grid-cols-3 h-16 max-w-lg mx-auto">
            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => onNavigateTab('overview')}
              className={`relative flex flex-col items-center justify-center gap-1 text-[11px] ${
                activeTab !== 'settings' ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {activeTab !== 'settings' && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-10 h-[3px] rounded-full bg-brand"
                />
              )}
              <span className="h-6 flex items-center justify-center">
                <LayoutGrid className="w-5 h-5" />
              </span>
              <span className="leading-none">{lang === 'vi' ? 'Tất cả quỹ' : 'All Funds'}</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              onClick={onOpenCreateWorkspace}
              className="relative flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-brand"
            >
              <span className="w-6 h-6 rounded-full bg-brand text-white shadow-xs shadow-brand/30 flex items-center justify-center">
                <Plus className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span className="leading-none">{lang === 'vi' ? 'Tạo quỹ mới' : 'New Fund'}</span>
            </motion.button>

            <motion.button
              type="button"
              whileTap={{ scale: 0.9 }}
              onClick={() => onSetMenuOpen(true)}
              className={`relative flex flex-col items-center justify-center gap-1 text-[11px] ${
                activeTab === 'settings' || menuOpen ? 'text-brand font-bold' : 'text-slate-600 font-semibold'
              }`}
            >
              {activeTab === 'settings' && (
                <motion.span
                  layoutId="mobile-tab-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute top-0 w-10 h-[3px] rounded-full bg-brand"
                />
              )}
              <span className="h-6 flex items-center justify-center">
                <Menu className="w-5 h-5" />
              </span>
              <span className="leading-none">{lang === 'vi' ? 'Menu' : 'Menu'}</span>
            </motion.button>
          </div>
        )}
      </nav>

      {/* REDESIGNED MOBILE MENU SHEET */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => {
              if (e.target === e.currentTarget) onSetMenuOpen(false);
            }}
            className="lg:hidden fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end"
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 380, damping: 36 }}
              drag="y"
              dragControls={dragControls}
              dragListener={false}
              dragConstraints={{ top: 0, bottom: 0 }}
              dragElastic={{ top: 0.04, bottom: 0.45 }}
              onDragEnd={(_, info) => {
                if (info.offset.y > 90 || info.velocity.y > 450) {
                  onSetMenuOpen(false);
                }
              }}
              className="w-full bg-[#F5F7FA] rounded-t-3xl border-t border-slate-200 max-h-[88vh] flex flex-col shadow-2xl overflow-hidden"
            >
              {/* Drag Handle & Sticky Sheet Header (swipe down to dismiss) */}
              <div
                onPointerDown={(e) => {
                  if ((e.target as HTMLElement).closest('button')) return;
                  dragControls.start(e);
                }}
                className="bg-white px-4 pt-2.5 pb-3 border-b border-slate-200/80 shrink-0 touch-none cursor-grab active:cursor-grabbing"
              >
                <div className="w-11 h-1.5 bg-slate-200 rounded-full mx-auto mb-2.5" />
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {activeWorkspace && (
                      <span
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${modeIconTileClass(activeWorkspace.mode)}`}
                      >
                        <ModeBadgeIcon mode={activeWorkspace.mode} className="w-4 h-4" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <h2 className="text-base font-bold text-slate-900 truncate">
                        {activeWorkspace
                          ? activeWorkspace.name
                          : lang === 'vi'
                            ? 'Menu & Tài khoản'
                            : 'Menu & Account'}
                      </h2>
                      {activeWorkspace && (
                        <div className="text-xs text-slate-500 flex items-center gap-1.5 mt-0.5">
                          <span>{modeLabel(activeWorkspace.mode, lang)}</span>
                          <span>·</span>
                          <span className="font-mono font-semibold text-slate-600">
                            {activeWorkspace.base_currency}
                          </span>
                          {activeCycle && (
                            <>
                              <span>·</span>
                              <span className="truncate">{activeCycle.name}</span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.9 }}
                    onClick={() => onSetMenuOpen(false)}
                    aria-label={lang === 'vi' ? 'Đóng menu' : 'Close menu'}
                    className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-600 flex items-center justify-center shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </motion.button>
                </div>
              </div>

              {/* Scrollable Sheet Content with Subtle Stagger */}
              <motion.div
                initial="hidden"
                animate="visible"
                variants={{
                  hidden: {},
                  visible: { transition: { delayChildren: 0.04, staggerChildren: 0.04 } },
                }}
                className="flex-1 overflow-y-auto px-4 py-4 space-y-5 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
              >
                {/* Quick Actions Strip inside a Workspace */}
                {activeWorkspace ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSetMenuOpen(false);
                          onViewAllWorkspaces();
                        }}
                        className="min-h-[44px] px-3 rounded-2xl bg-white border border-slate-200/90 text-xs font-semibold text-slate-800 flex items-center justify-center gap-2 shadow-2xs active:scale-[0.98] transition-all"
                      >
                        <LayoutGrid className="w-4 h-4 text-slate-500 shrink-0" />
                        <span>{lang === 'vi' ? 'Tất cả các Quỹ' : 'All Funds'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSetMenuOpen(false);
                          onOpenCreateWorkspace();
                        }}
                        className="min-h-[44px] px-3 rounded-2xl bg-white border border-sky-200 text-xs font-semibold text-brand flex items-center justify-center gap-1.5 shadow-2xs active:scale-[0.98] transition-all"
                      >
                        <Plus className="w-4 h-4 stroke-[2.5] shrink-0" />
                        <span>{lang === 'vi' ? 'Tạo quỹ mới' : 'New Fund'}</span>
                      </button>
                    </div>

                    {activeWorkspace.mode !== 'PERSONAL' && (
                      <button
                        type="button"
                        onClick={() => {
                          onSetMenuOpen(false);
                          onOpenShareSheet();
                        }}
                        className="w-full min-h-[48px] px-4 rounded-2xl bg-brand hover:bg-brand-hover text-white text-xs font-bold flex items-center justify-between gap-3 shadow-sm shadow-brand/20 active:scale-[0.99] transition-all"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Share2 className="w-4 h-4 shrink-0" />
                          <span className="truncate">
                            {lang === 'vi'
                              ? 'Chia sẻ tổng kết & Nhắc đóng quỹ'
                              : 'Share Summary & Payment Reminders'}
                          </span>
                        </span>
                        <ChevronRight className="w-4 h-4 shrink-0 opacity-80" />
                      </button>
                    )}

                    {/* Active Cycle Entry Card -> Dedicated Cycle History Page */}
                    {cycles.length > 0 && activeCycle && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                          {lang === 'vi' ? 'Kỳ quỹ đang xem' : 'Active Cycle'}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectNav('cycles')}
                          className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-3 text-left transition-all active:scale-[0.99] ${
                            activeTab === 'cycles'
                              ? 'border-brand/50 bg-sky-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 border border-sky-200/70 flex items-center justify-center shrink-0">
                              <Calendar className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {activeCycle.name}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                <span className="font-mono">{activeCycle.code}</span>
                                {' · '}
                                {lang === 'vi'
                                  ? `Xem tất cả ${cycles.length} kỳ quỹ`
                                  : `View all ${cycles.length} cycles`}
                              </div>
                            </div>
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </button>

                        {activeCycle.status !== 'OPEN' &&
                          cycles.some((c) => c.status === 'OPEN') && (
                            <button
                              type="button"
                              onClick={() => {
                                const openOne = cycles.find((c) => c.status === 'OPEN');
                                if (openOne) {
                                  onSelectCycle(openOne.id);
                                  onSetMenuOpen(false);
                                }
                              }}
                              className="w-full min-h-[40px] px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>
                                {lang === 'vi' ? 'Quay về kỳ đang mở' : 'Back to open cycle'}
                              </span>
                            </button>
                          )}
                      </div>
                    )}

                    {/* Grouped Navigation Lists */}
                    {groupedSections.map((section) => (
                      <motion.div
                        key={section.key}
                        variants={{
                          hidden: { opacity: 0, y: 10 },
                          visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } },
                        }}
                        className="space-y-1.5"
                      >
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                          {section.title}
                        </div>
                        <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-2xs">
                          {section.items.map((item) => {
                            const meta = MENU_META[item.id];
                            const isCurrent = activeTab === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onTouchStart={() => onPreloadTab(item.id)}
                                onClick={() => handleSelectNav(item.id)}
                                className={`w-full min-h-[56px] px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors active:bg-slate-50 ${
                                  isCurrent ? 'bg-sky-50/70' : 'bg-white'
                                }`}
                              >
                                <span
                                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                    isCurrent
                                      ? 'bg-brand text-white shadow-xs shadow-brand/25'
                                      : meta?.iconBg || 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {meta?.icon || item.icon}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`text-sm font-bold leading-snug truncate ${
                                      isCurrent ? 'text-brand' : 'text-slate-900'
                                    }`}
                                  >
                                    {item.label}
                                  </div>
                                  <div className="text-xs text-slate-500 truncate mt-0.5">
                                    {lang === 'vi' ? meta?.subVi : meta?.subEn}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {item.badge !== undefined && item.badge > 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-mono font-semibold">
                                      {item.badge}
                                    </span>
                                  )}
                                  <ChevronRight
                                    className={`w-4 h-4 ${
                                      isCurrent ? 'text-brand' : 'text-slate-300'
                                    }`}
                                  />
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </motion.div>
                    ))}
                  </div>
                ) : (
                  /* Directory Mode Menu Items */
                  <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-2xs">
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateTab('overview');
                        onSetMenuOpen(false);
                      }}
                      className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center gap-3 text-left active:bg-slate-50"
                    >
                      <span className="w-9 h-9 rounded-xl bg-sky-50 text-[#0080EE] flex items-center justify-center shrink-0">
                        <LayoutGrid className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900">
                          {lang === 'vi' ? 'Tất cả các Quỹ' : 'All Funds'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {lang === 'vi' ? 'Xem và mở danh sách quỹ của bạn' : 'Browse and open your funds'}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetMenuOpen(false);
                        onOpenCreateWorkspace();
                      }}
                      className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center gap-3 text-left active:bg-slate-50"
                    >
                      <span className="w-9 h-9 rounded-xl bg-brand text-white flex items-center justify-center shrink-0">
                        <Plus className="w-4 h-4 stroke-[2.5]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900">
                          {lang === 'vi' ? 'Tạo quỹ mới' : 'Create New Fund'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {lang === 'vi' ? 'Quỹ cá nhân, nhóm gia đình hoặc tổ chức' : 'Personal, group, or organization fund'}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onSetMenuOpen(false);
                        onOpenImportDb();
                      }}
                      className="w-full min-h-[56px] px-3.5 py-2.5 flex items-center gap-3 text-left active:bg-slate-50"
                    >
                      <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                        <Database className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900">
                          {lang === 'vi' ? 'Khôi phục quỹ từ bản sao lưu' : 'Restore From Backup'}
                        </div>
                        <div className="text-xs text-slate-500">
                          {lang === 'vi' ? 'Nhập lại dữ liệu JSON đã xuất trước đó' : 'Import a previously exported JSON backup'}
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-300 shrink-0" />
                    </button>
                  </div>
                )}

                {/* Quick Preferences Strip: Privacy + Language + Install */}
                <motion.div
                  variants={{
                    hidden: { opacity: 0, y: 10 },
                    visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } },
                  }}
                  className="space-y-2"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                    {lang === 'vi' ? 'Tiện ích nhanh' : 'Quick Preferences'}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={onTogglePrivacyMode}
                      className={`min-h-[48px] px-3 rounded-2xl border text-left flex items-center gap-2.5 transition-colors ${
                        privacyMode
                          ? 'border-amber-300 bg-amber-50 text-amber-950'
                          : 'border-slate-200/90 bg-white text-slate-800'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          privacyMode ? 'bg-amber-200/70 text-amber-800' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {privacyMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold leading-tight truncate">
                          {lang === 'vi' ? 'Ẩn số liệu' : 'Privacy'}
                        </div>
                        <div className="text-[11px] opacity-75 leading-tight mt-0.5">
                          {privacyMode
                            ? lang === 'vi'
                              ? 'Đang bật'
                              : 'ON'
                            : lang === 'vi'
                              ? 'Đang tắt'
                              : 'OFF'}
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleLang}
                      className="min-h-[48px] px-3 rounded-2xl border border-slate-200/90 bg-white text-slate-800 text-left flex items-center gap-2.5 transition-colors active:bg-slate-50"
                    >
                      <span className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center shrink-0">
                        <LangFlag lang={lang} className="w-5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold leading-tight truncate">
                          {lang === 'vi' ? 'Ngôn ngữ' : 'Language'}
                        </div>
                        <div className="text-[11px] text-slate-500 leading-tight mt-0.5">
                          {lang === 'vi' ? 'Tiếng Việt' : 'English'}
                        </div>
                      </div>
                    </button>
                  </div>

                  <PWAInstallButton
                    lang={lang}
                    className="w-full min-h-[46px] px-3.5 rounded-2xl border-slate-200/90 justify-center shadow-2xs"
                  />

                  {advancedMode && simulatedOffline && (
                    <button
                      type="button"
                      onClick={onExitSimulatedOffline}
                      className="w-full min-h-[44px] px-3.5 rounded-2xl border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 flex items-center justify-center gap-2"
                    >
                      <Wifi className="w-4 h-4 text-amber-700" />
                      <span>{lang === 'vi' ? 'Tắt chế độ thử mất mạng' : 'Exit Offline Test'}</span>
                    </button>
                  )}
                </motion.div>

                {/* Account Footer Card */}
                <motion.div
                  variants={{
                    hidden: { opacity: 0, y: 10 },
                    visible: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } },
                  }}
                  className="bg-white rounded-2xl border border-slate-200/90 p-3 flex items-center justify-between gap-2.5 shadow-2xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onOpenSettings('personal_profile');
                      onSetMenuOpen(false);
                    }}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left active:opacity-80"
                  >
                    {showAvatarImg ? (
                      <img
                        src={userAvatarUrl}
                        alt={userDisplayName}
                        referrerPolicy="no-referrer"
                        onError={() => setFailedAvatarUrl(userAvatarUrl)}
                        className="w-10 h-10 rounded-full border border-slate-200 object-cover shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-brand/10 border border-brand/20 text-brand font-semibold text-xs flex items-center justify-center shrink-0">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {userDisplayName}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {maskEmailAddress(userEmail)}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onSetMenuOpen(false);
                      onSignOut();
                    }}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 hover:bg-red-50 hover:border-red-200 text-xs font-semibold text-red-600 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{lang === 'vi' ? 'Thoát' : 'Sign out'}</span>
                  </button>
                </motion.div>
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
