import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useDragControls } from 'motion/react';
import {
  Building2,
  Check,
  Sparkles,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { Lang, WorkspaceMode } from '../types/ledger.ts';

interface CreateWorkspaceModalProps {
  open: boolean;
  lang: Lang;
  creating: boolean;
  onClose: () => void;
  onSubmit: (payload: { name: string; mode: WorkspaceMode; baseCurrency: string }) => Promise<void>;
}

interface FundTypeOption {
  mode: WorkspaceMode;
  icon: React.ReactNode;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  titleVi: string;
  titleEn: string;
  tagVi?: string;
  tagEn?: string;
  descVi: string;
  descEn: string;
  examplesVi: string;
  examplesEn: string;
  highlightsVi: string[];
  highlightsEn: string[];
  placeholderVi: string;
  placeholderEn: string;
}

const FUND_TYPES: FundTypeOption[] = [
  {
    mode: 'GROUP',
    icon: <Users className="w-5 h-5" />,
    accentBg: 'bg-sky-50',
    accentText: 'text-[#0080EE]',
    accentBorder: 'border-sky-200',
    titleVi: 'Quỹ nhóm / Gia đình',
    titleEn: 'Group / Family Fund',
    tagVi: 'Phổ biến nhất',
    tagEn: 'Most popular',
    descVi: 'Quản lý quỹ chung minh bạch, chia tiền công bằng, tạo mã VietQR thu quỹ và quyết toán cuối kỳ.',
    descEn: 'Shared transparent fund with fair cost splitting, VietQR collection links, and end-of-cycle settlement.',
    examplesVi: 'Quỹ lớp, Nhóm đi chơi, Đội bóng, Quỹ gia đình',
    examplesEn: 'Trip group, Sports club, Class fund, Family budget',
    highlightsVi: [
      'Gửi link tổng kết & mã VietQR riêng cho từng thành viên qua Zalo',
      'Tự động tính ai còn thiếu, ai cần nhận lại khi chốt kỳ',
    ],
    highlightsEn: [
      'Share public ledger & personal VietQR reminders with members',
      'Automatically calculate balances & settlements per cycle',
    ],
    placeholderVi: 'VD: Quỹ Đà Nẵng 2026, Quỹ Đội Bóng Thứ 5...',
    placeholderEn: 'e.g. Weekend Trip Fund, Family Shared Fund...',
  },
  {
    mode: 'PERSONAL',
    icon: <Wallet className="w-5 h-5" />,
    accentBg: 'bg-violet-50',
    accentText: 'text-violet-600',
    accentBorder: 'border-violet-200',
    titleVi: 'Quỹ cá nhân',
    titleEn: 'Personal Fund',
    descVi: 'Theo dõi thu chi, nhiều tài khoản/ví và mục tiêu tiết kiệm của riêng một mình bạn.',
    descEn: 'Track personal income, expenses, multiple wallets, and savings goals privately.',
    examplesVi: 'Chi tiêu hàng tháng, Quỹ du lịch cá nhân, Tiết kiệm mua xe',
    examplesEn: 'Monthly spending, Personal savings, Side project',
    highlightsVi: [
      'Giao diện gọn nhẹ, ẩn các mục chia nhóm không cần thiết',
      'Quản lý nhiều hũ quỹ con, ví tiền mặt & lịch thu chi định kỳ',
    ],
    highlightsEn: [
      'Streamlined interface with group clutter hidden',
      'Manage sub-funds, wallets, and recurring bills easily',
    ],
    placeholderVi: 'VD: Chi tiêu cá nhân 2026, Quỹ tiết kiệm du lịch...',
    placeholderEn: 'e.g. Personal Budget 2026, Emergency Savings...',
  },
  {
    mode: 'ORGANIZATION',
    icon: <Building2 className="w-5 h-5" />,
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-700',
    accentBorder: 'border-amber-200',
    titleVi: 'Quỹ tổ chức / Công ty',
    titleEn: 'Organization / Company Fund',
    descVi: 'Quản trị tài chính chặt chẽ với phân quyền duyệt chi, theo dõi tạm ứng – hoàn ứng và xuất báo cáo.',
    descEn: 'Structured treasury with approval workflows, employee advances, departments, and audit exports.',
    examplesVi: 'Quỹ công đoàn, Văn phòng, CLB quy mô lớn, Quỹ dự án',
    examplesEn: 'Office fund, Club treasury, Non-profit, Team project',
    highlightsVi: [
      'Bật quy trình duyệt phiếu chi & theo dõi công nợ tạm ứng',
      'Phân nhóm theo phòng ban & xuất bảng kê Excel/PDF đầy đủ',
    ],
    highlightsEn: [
      'Built-in expense approval queue & advance tracking',
      'Department sub-groups with full Excel/PDF audit exports',
    ],
    placeholderVi: 'VD: Quỹ Công đoàn Công ty, Quỹ CLB Nhiếp ảnh...',
    placeholderEn: 'e.g. Acme Office Treasury, Community Club Fund...',
  },
];

const CURRENCIES = [
  { code: 'VND', symbol: '₫', labelVi: 'Việt Nam Đồng', labelEn: 'Vietnamese Dong' },
  { code: 'USD', symbol: '$', labelVi: 'Đô la Mỹ', labelEn: 'US Dollar' },
  { code: 'EUR', symbol: '€', labelVi: 'Euro', labelEn: 'Euro' },
  { code: 'SGD', symbol: 'S$', labelVi: 'Đô la Singapore', labelEn: 'Singapore Dollar' },
];

export const CreateWorkspaceModal: React.FC<CreateWorkspaceModalProps> = ({
  open,
  lang,
  creating,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<WorkspaceMode>('GROUP');
  const [currency, setCurrency] = useState('VND');
  const dragControls = useDragControls();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !creating) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, creating, onClose]);

  const selectedOption = FUND_TYPES.find((f) => f.mode === mode) || FUND_TYPES[0];

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;
    await onSubmit({ name: trimmed, mode, baseCurrency: currency });
    setName('');
    setMode('GROUP');
    setCurrency('VND');
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) onClose();
          }}
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
        >
          <motion.form
            initial={{ opacity: 0, y: 44, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 40, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 34 }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.45 }}
            onDragEnd={(_, info) => {
              if (!creating && (info.offset.y > 90 || info.velocity.y > 450)) {
                onClose();
              }
            }}
            onSubmit={handleFormSubmit}
            className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl border border-slate-200/90 shadow-2xl max-h-[92vh] flex flex-col overflow-hidden"
          >
            {/* Mobile drag handle (swipe down to close) */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="sm:hidden pt-3 pb-1.5 flex justify-center shrink-0 touch-none cursor-grab active:cursor-grabbing"
            >
              <div className="w-11 h-1.5 rounded-full bg-slate-200" />
            </div>

            {/* Header */}
            <div
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                dragControls.start(e);
              }}
              className="px-5 pt-2 sm:pt-5 pb-3.5 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0"
            >
              <div>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
                  {lang === 'vi' ? 'Tạo quỹ mới' : 'Create New Fund'}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {lang === 'vi'
                    ? 'Hãy chọn đúng loại quỹ trước khi tạo (không thể đổi loại quỹ sau khi đã tạo; tên quỹ và tiền tệ vẫn sửa được sau).'
                    : 'Choose your fund type carefully (cannot be changed after creation; name and currency remain editable).'}
                </p>
              </div>
              <motion.button
                type="button"
                disabled={creating}
                whileTap={{ scale: 0.9 }}
                onClick={onClose}
                aria-label={lang === 'vi' ? 'Đóng' : 'Close'}
                className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200/80 text-slate-600 flex items-center justify-center shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
              {/* Step 1: Fund Type Explanation Cards */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {lang === 'vi' ? '1. Chọn loại quỹ' : '1. Choose fund type'}
                  </label>
                  <span className="text-[11px] font-medium text-amber-700">
                    {lang === 'vi' ? 'Cố định sau khi tạo' : 'Fixed after creation'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {FUND_TYPES.map((opt) => {
                    const selected = mode === opt.mode;
                    const highlights = lang === 'vi' ? opt.highlightsVi : opt.highlightsEn;
                    return (
                      <motion.button
                        key={opt.mode}
                        type="button"
                        layout="position"
                        whileTap={{ scale: 0.988 }}
                        transition={{ layout: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } }}
                        onClick={() => setMode(opt.mode)}
                        aria-pressed={selected}
                        className={`w-full text-left rounded-2xl border p-3.5 transition-colors ${
                          selected
                            ? 'border-brand bg-sky-50/65 ring-2 ring-brand/15 shadow-xs'
                            : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <motion.div
                            animate={{ scale: selected ? 1.04 : 1 }}
                            transition={{ type: 'spring', stiffness: 460, damping: 28 }}
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                              selected
                                ? 'bg-brand text-white border-brand shadow-xs shadow-brand/25'
                                : `${opt.accentBg} ${opt.accentText} ${opt.accentBorder}`
                            }`}
                          >
                            {opt.icon}
                          </motion.div>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-slate-900">
                                  {lang === 'vi' ? opt.titleVi : opt.titleEn}
                                </span>
                                {(opt.tagVi || opt.tagEn) && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-100/90 text-[#0066CC] text-[11px] font-semibold">
                                    <Sparkles className="w-2.5 h-2.5" />
                                    {lang === 'vi' ? opt.tagVi : opt.tagEn}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                                  selected
                                    ? 'bg-brand border-brand text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                <AnimatePresence>
                                  {selected && (
                                    <motion.span
                                      initial={{ scale: 0.2, opacity: 0 }}
                                      animate={{ scale: 1, opacity: 1 }}
                                      exit={{ scale: 0.2, opacity: 0 }}
                                      transition={{ type: 'spring', stiffness: 520, damping: 26 }}
                                      className="flex items-center justify-center"
                                    >
                                      <Check className="w-3 h-3 stroke-[3]" />
                                    </motion.span>
                                  )}
                                </AnimatePresence>
                              </span>
                            </div>

                            <p className="text-xs text-slate-600 leading-relaxed">
                              {lang === 'vi' ? opt.descVi : opt.descEn}
                            </p>

                            <div className="text-[11px] text-slate-500 pt-0.5">
                              <span className="font-semibold text-slate-700">
                                {lang === 'vi' ? 'Ví dụ: ' : 'Examples: '}
                              </span>
                              <span>{lang === 'vi' ? opt.examplesVi : opt.examplesEn}</span>
                            </div>

                            <AnimatePresence initial={false}>
                              {selected && (
                                <motion.div
                                  initial={{ height: 0, opacity: 0 }}
                                  animate={{ height: 'auto', opacity: 1 }}
                                  exit={{ height: 0, opacity: 0 }}
                                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                                  className="overflow-hidden"
                                >
                                  <div className="mt-2 pt-2 border-t border-sky-200/70 space-y-1">
                                    {highlights.map((item, idx) => (
                                      <div
                                        key={idx}
                                        className="flex items-start gap-1.5 text-[11px] font-medium text-slate-700"
                                      >
                                        <Check className="w-3.5 h-3.5 text-brand shrink-0 mt-0.5" />
                                        <span>{item}</span>
                                      </div>
                                    ))}
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>
                        </div>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Fund Name */}
              <div className="space-y-1.5">
                <label
                  htmlFor="create-fund-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-500"
                >
                  {lang === 'vi' ? '2. Tên quỹ' : '2. Fund Name'}
                </label>
                <input
                  id="create-fund-name"
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={lang === 'vi' ? selectedOption.placeholderVi : selectedOption.placeholderEn}
                  className="w-full h-12 rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 transition-all"
                />
              </div>

              {/* Step 3: Base Currency */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {lang === 'vi' ? '3. Đơn vị tiền tệ' : '3. Base Currency'}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {CURRENCIES.map((cur) => {
                    const active = currency === cur.code;
                    return (
                      <motion.button
                        key={cur.code}
                        type="button"
                        whileTap={{ scale: 0.95 }}
                        onClick={() => setCurrency(cur.code)}
                        aria-pressed={active}
                        title={lang === 'vi' ? cur.labelVi : cur.labelEn}
                        className={`relative min-h-[46px] rounded-xl border px-2 py-2 flex flex-col items-center justify-center transition-colors ${
                          active
                            ? 'border-brand text-brand font-bold'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 font-semibold'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="create-ws-currency-pill"
                            transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-xl bg-sky-50 ring-2 ring-brand/15"
                          />
                        )}
                        <span className="relative z-10 text-xs font-mono leading-tight">{cur.code}</span>
                        <span className="relative z-10 text-[11px] opacity-75 leading-tight mt-0.5">{cur.symbol}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-slate-50/70 flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={creating}
                onClick={onClose}
                className="min-h-[46px] px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition-colors"
              >
                {lang === 'vi' ? 'Hủy' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={creating || !name.trim()}
                className="flex-1 min-h-[46px] px-5 rounded-xl bg-brand hover:bg-brand-hover disabled:opacity-50 text-white text-sm font-bold shadow-sm shadow-brand/25 transition-all active:scale-[0.99]"
              >
                {creating
                  ? lang === 'vi'
                    ? 'Đang tạo quỹ...'
                    : 'Creating fund...'
                  : lang === 'vi'
                    ? 'Tạo quỹ ngay'
                    : 'Create Fund'}
              </button>
            </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
