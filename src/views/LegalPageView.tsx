import React from 'react';
import { ArrowLeft, ShieldCheck, FileText } from 'lucide-react';
import { Lang } from '../types/ledger.ts';
import { LangFlag } from '../components/LangFlag.tsx';
import { PrivacyPolicyContent, LEGAL_PAGES_UPDATED_AT } from './legal/PrivacyPolicyContent.tsx';

export type LegalPageType = 'privacy' | 'terms';

interface LegalPageViewProps {
  type: LegalPageType;
  lang: Lang;
  onToggleLang: () => void;
  onNavigate: (path: '/' | '/privacy/' | '/terms/') => void;
}

export const LegalPageView: React.FC<LegalPageViewProps> = ({
  type,
  lang,
  onToggleLang,
  onNavigate,
}) => {
  const isPrivacy = type === 'privacy';

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="px-6 py-4 border-b border-slate-200/80 bg-white/98 lg:bg-white/85 lg:backdrop-blur-sm sticky top-0 z-20">
        <div className="max-w-4xl w-full mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-2.5 text-left hover:opacity-85 transition-opacity"
          >
            <img
              src="/assets/aistudio/logo-fundhub_9886d8fa.svg"
              alt="FundHub"
              className="w-8 h-8 object-contain shrink-0"
            />
            <div className="leading-tight">
              <div className="text-sm font-bold text-slate-900 tracking-tight">FundHub</div>
              <div className="text-[11px] font-medium text-slate-500">Your Funds, One Place</div>
            </div>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleLang}
              aria-label={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
              title={lang === 'vi' ? 'Tiếng Việt (Bấm để chuyển English)' : 'English (Click for Tiếng Việt)'}
              className="min-h-[36px] px-2.5 sm:px-3 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-2"
            >
              <LangFlag lang={lang} className="w-5 h-3.5" />
              <span className="hidden sm:inline">{lang === 'vi' ? 'Tiếng Việt' : 'English'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="min-h-[36px] px-3 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{lang === 'vi' ? 'Trang chủ' : 'Home'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-6 py-10">
        <article className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-3xl p-6 sm:p-10 shadow-xs space-y-6 text-slate-700 text-sm leading-relaxed">
          <div className="space-y-2 pb-5 border-b border-slate-100">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-xs font-semibold">
              {isPrivacy ? <ShieldCheck className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
              <span>
                {isPrivacy
                  ? lang === 'vi'
                    ? 'Chính sách bảo mật'
                    : 'Privacy Policy'
                  : lang === 'vi'
                    ? 'Điều khoản dịch vụ'
                    : 'Terms of Service'}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              {isPrivacy
                ? lang === 'vi'
                  ? 'Chính sách bảo mật FundHub'
                  : 'FundHub Privacy Policy'
                : lang === 'vi'
                  ? 'Điều khoản dịch vụ FundHub'
                  : 'FundHub Terms of Service'}
            </h1>
            <p className="text-xs text-slate-500">
              {lang === 'vi'
                ? `Cập nhật lần cuối: ${LEGAL_PAGES_UPDATED_AT.vi}`
                : `Last updated: ${LEGAL_PAGES_UPDATED_AT.en}`}
            </p>
          </div>

          {isPrivacy ? (
            <PrivacyPolicyContent lang={lang} />
          ) : lang === 'vi' ? (
            <div className="space-y-5">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">1. Chấp nhận điều khoản</h2>
                <p>
                  Bằng việc truy cập và sử dụng nền tảng <strong>FundHub</strong>, bạn đồng ý tuân thủ các điều khoản dịch vụ dưới đây.
                  FundHub là công cụ hỗ trợ ghi chép, minh bạch thu chi và đối soát quỹ cho cá nhân, nhóm và tổ chức.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">2. Trách nhiệm về dữ liệu & giao dịch</h2>
                <ul className="list-disc pl-5 space-y-1">
                  <li>FundHub chỉ ghi nhận sổ sách thu chi nội bộ và tạo mã VietQR chuyển khoản ngân hàng; nền tảng không trực tiếp giữ tiền hoặc thực hiện chuyển khoản hộ người dùng.</li>
                  <li>Chủ quỹ và thành viên tự chịu trách nhiệm về tính chính xác của số tiền, nội dung giao dịch và tài khoản ngân hàng đã khai báo.</li>
                  <li>Để đảm bảo tính minh bạch, các giao dịch đã xác nhận không thể chỉnh sửa trực tiếp mà sẽ được điều chỉnh thông qua giao dịch hoàn tiền hoặc điều chỉnh liên kết.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">3. Hành vi bị nghiêm cấm</h2>
                <p>
                  Người dùng không được sử dụng FundHub cho các hoạt động vi phạm pháp luật, gian lận tài chính, phát tán mã độc hoặc
                  cố tình truy cập trái phép vào dữ liệu của quỹ khác.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">4. Sao lưu lên Google Drive</h2>
                <p>
                  Sao lưu lên Google Drive là tùy chọn. Tệp được lưu trong Drive của chính bạn và chịu thêm điều khoản của Google.
                  Bạn tự quản lý dung lượng Drive và việc chia sẻ tệp. Nếu bạn xóa tệp trên Drive hoặc ngắt kết nối, FundHub không
                  lấy lại được các tệp đó. Cách FundHub dùng dữ liệu Google được nêu trong Chính sách bảo mật.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">5. Thay đổi & giới hạn trách nhiệm</h2>
                <p>
                  Chúng tôi luôn nỗ lực duy trì dịch vụ ổn định và sao lưu an toàn, đồng thời khuyến khích các quỹ định kỳ xuất lưu trữ
                  báo cáo thu chi (Excel/JSON) trong mục Lịch sử & Xuất báo cáo. Điều khoản này có thể được cập nhật khi tính năng mới được bổ sung.
                </p>
              </section>
            </div>
          ) : (
            <div className="space-y-5">
              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">1. Acceptance of Terms</h2>
                <p>
                  By accessing or using <strong>FundHub</strong>, you agree to these Terms of Service. FundHub provides transparent
                  ledger tracking, split calculations, and reconciliation tools for individuals, groups, and organizations.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">2. Ledger Records & Financial Responsibility</h2>
                <ul className="list-disc pl-5 space-y-1">
                  <li>FundHub is a bookkeeping and VietQR generation platform; it does not custody funds or execute bank transfers on your behalf.</li>
                  <li>Workspace owners and members are responsible for verifying transaction amounts, bank account numbers, and settlement transfers.</li>
                  <li>Confirmed entries are locked to preserve transparency and are adjusted via linked refund or correction transactions.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">3. Prohibited Conduct</h2>
                <p>
                  You agree not to use FundHub for unlawful activities, financial fraud, or unauthorized attempts to access other funds
                  or bypass security controls.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">4. Google Drive Backup</h2>
                <p>
                  Backing up to Google Drive is optional. Files are stored in your own Drive and are also subject to Google's terms.
                  You manage your Drive storage and file sharing. If you delete files in Drive or disconnect, FundHub cannot recover
                  them. How FundHub uses Google data is described in the Privacy Policy.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="text-base font-bold text-slate-900">5. Service Availability & Backups</h2>
                <p>
                  While we strive for high availability, we recommend periodically exporting your reports (Excel/JSON) from the History & Reports tab.
                  These terms may be updated as new features are introduced.
                </p>
              </section>
            </div>
          )}
        </article>
      </main>

      <footer className="px-6 py-5 border-t border-slate-200/80 bg-white/60">
        <div className="max-w-4xl w-full mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <div>© 2026 FundHub. All rights reserved.</div>
          <div className="flex items-center gap-4">
            <a
              href="/privacy/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/privacy/');
              }}
              className={`transition-colors ${
                isPrivacy ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Chính sách bảo mật' : 'Privacy Policy'}
            </a>
            <a
              href="/terms/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/terms/');
              }}
              className={`transition-colors ${
                !isPrivacy ? 'text-slate-900 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              {lang === 'vi' ? 'Điều khoản dịch vụ' : 'Terms of Service'}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
