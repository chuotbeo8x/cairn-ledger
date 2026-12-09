import React from 'react';
import { Lang } from '../../types/ledger.ts';

export const LEGAL_PAGES_UPDATED_AT = { vi: '09/12/2026', en: 'December 9, 2026' } as const;

const GOOGLE_USER_DATA_POLICY_URL = 'https://developers.google.com/terms/api-services-user-data-policy';
const GOOGLE_ACCOUNT_CONNECTIONS_URL = 'https://myaccount.google.com/connections';
const CONTACT_EMAIL = 'fundhubapp@gmail.com';

const linkClass = 'text-brand underline underline-offset-2 hover:text-brand-hover';
const h2Class = 'text-base font-bold text-slate-900';

const ExternalLink: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
    {children}
  </a>
);

const ContactEmailLink: React.FC = () => (
  <a href={`mailto:${CONTACT_EMAIL}`} className={linkClass}>
    {CONTACT_EMAIL}
  </a>
);

const PrivacyPolicyVi: React.FC = () => (
  <div className="space-y-6">
    <section className="space-y-2 rounded-2xl bg-slate-50 border border-slate-200 p-4">
      <h2 className={h2Class}>Tóm tắt</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>FundHub dùng dữ liệu của bạn chỉ để chạy sổ quỹ và các tính năng bạn bật.</li>
        <li>
          Nếu bạn kết nối Google Drive, FundHub <strong>chỉ thấy các tệp do chính FundHub tạo</strong> trong Drive của
          bạn. Các tệp khác trên Drive, FundHub không xem được.
        </li>
        <li>Chúng tôi không bán dữ liệu, không dùng dữ liệu để quảng cáo.</li>
        <li>Bạn có thể ngắt kết nối Drive bất cứ lúc nào trong Cài đặt hoặc trong tài khoản Google.</li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>1. Dữ liệu chúng tôi thu thập</h2>
      <p>
        <strong>Khi bạn đăng nhập bằng Google:</strong> chúng tôi nhận mã tài khoản, tên hiển thị, địa chỉ email và ảnh
        đại diện để nhận ra bạn.
      </p>
      <p>
        <strong>Dữ liệu bạn tự nhập:</strong> tên quỹ, danh sách thành viên, các khoản thu, chi, tạm ứng, thông tin tài
        khoản nhận tiền VietQR, tên tệp hóa đơn và lịch sử hoạt động.
      </p>
      <p>
        <strong>Chế độ lưu trên máy (không đăng nhập):</strong> dữ liệu sổ quỹ chỉ nằm trên thiết bị của bạn, không gửi
        lên máy chủ của chúng tôi.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>2. Dữ liệu Google Drive (chỉ khi bạn kết nối)</h2>
      <p>
        Tính năng sao lưu lên Google Drive là tùy chọn. Khi bạn bấm <strong>Kết nối Google Drive</strong>, FundHub xin
        một quyền duy nhất:
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <code className="text-xs bg-slate-100 px-1 rounded">drive.file</code>: xem và quản lý{' '}
          <strong>chỉ những tệp, thư mục do FundHub tạo</strong> trong Drive của bạn.
        </li>
      </ul>
      <p>Với quyền này, FundHub làm những việc sau:</p>
      <ul className="list-disc pl-5 space-y-1">
        <li>Đọc email và tên tài khoản Drive, để hiện dòng "Đã kết nối với …" trong Cài đặt.</li>
        <li>Tạo thư mục <strong>FundHub</strong> và các thư mục con theo quỹ, theo tháng.</li>
        <li>Tải lên tệp hóa đơn bạn đính kèm vào giao dịch (.pdf, .xml, .png, .jpg).</li>
        <li>
          Nếu bạn bật tự động sao lưu dữ liệu: tải lên bản sao lưu sổ quỹ (tệp .json), và tự xóa các bản sao lưu cũ do
          FundHub tạo theo lịch giữ bản ghi trong Cài đặt.
        </li>
        <li>
          Đọc lại các tệp FundHub đã tạo khi bạn yêu cầu: mở hóa đơn, tải tất cả hóa đơn thành tệp ZIP, xem danh sách
          bản sao lưu, khôi phục dữ liệu.
        </li>
      </ul>
      <p>
        FundHub <strong>không</strong> xem, đọc, sửa hay xóa bất kỳ tệp nào khác trong Drive của bạn, và không tự chia
        sẻ tệp cho ai. Tệp FundHub tạo mặc định chỉ mình bạn xem được.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>3. Dữ liệu Google được dùng vào việc gì</h2>
      <p>
        Dữ liệu nhận từ Google chỉ dùng để chạy các tính năng bạn thấy trong app: đăng nhập, sao lưu hóa đơn và sao lưu,
        khôi phục dữ liệu sổ quỹ. Chúng tôi <strong>không</strong>:
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>bán dữ liệu Google của bạn, hay dùng nó để quảng cáo;</li>
        <li>dùng dữ liệu Google để đánh giá khả năng vay, tín dụng của bạn;</li>
        <li>dùng dữ liệu Google Drive để huấn luyện mô hình trí tuệ nhân tạo (AI);</li>
        <li>gửi tệp hay nội dung từ Google Drive tới Trợ lý AI hoặc bất kỳ dịch vụ AI nào;</li>
        <li>
          cho người khác đọc dữ liệu Google của bạn, trừ khi bạn đồng ý, khi cần để xử lý sự cố bảo mật, hoặc khi pháp
          luật bắt buộc.
        </li>
      </ul>
      <p className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-sky-900">
        Việc FundHub sử dụng và chuyển cho ứng dụng khác thông tin nhận được từ Google API tuân thủ{' '}
        <ExternalLink href={GOOGLE_USER_DATA_POLICY_URL}>Chính sách dữ liệu người dùng của Google API Services</ExternalLink>
        , bao gồm các yêu cầu về Sử dụng giới hạn (Limited Use).
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>4. Dữ liệu được lưu ở đâu</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <strong>Tệp hóa đơn và tệp sao lưu:</strong> nằm trong Google Drive của chính bạn. Máy chủ FundHub không giữ
          bản sao các tệp này.
        </li>
        <li>
          <strong>Thông tin sao lưu gắn với giao dịch</strong> (lưu trên Google Firebase cùng sổ quỹ): mã tệp trên Drive,
          đường dẫn mở tệp, tên tệp, tên người đã sao lưu và thời gian. Thành viên cùng quỹ thấy được thông tin này, ví dụ
          "Hóa đơn nằm trong Drive của Lan". Mở được tệp hay không là do quyền chia sẻ trên Drive của người sao lưu.
        </li>
        <li>
          <strong>Trên thiết bị của bạn:</strong> email Drive đã kết nối, mã thư mục FundHub, cài đặt và thời điểm sao lưu
          dữ liệu gần nhất, và các tệp hóa đơn đang chờ tải lên (tự xóa sau khi tải xong).
        </li>
        <li>
          <strong>Khóa truy cập Google Drive:</strong> chỉ nằm trong bộ nhớ khi app đang mở, hết hạn sau khoảng 1 giờ.
          Khóa này không được lưu lại và không gửi lên máy chủ FundHub. Tệp đi thẳng từ trình duyệt của bạn lên Drive.
        </li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>5. Chia sẻ với bên khác</h2>
      <p>Chúng tôi chỉ dùng các nhà cung cấp cần thiết để app chạy:</p>
      <ul className="list-disc pl-5 space-y-1">
        <li>Google Firebase: đăng nhập và lưu sổ quỹ.</li>
        <li>Vercel: chạy trang web FundHub.</li>
        <li>
          Groq: chỉ khi bạn dùng Trợ lý AI hoặc nói để nhập nhanh giao dịch. App gửi câu bạn hỏi hoặc câu bạn nói (đã đổi
          thành chữ) cùng bản tóm tắt quỹ đang mở (tên quỹ, tên hiển thị thành viên, tiêu đề và số tiền giao dịch) để trả
          lời hoặc tự điền phiếu. Bản tóm tắt không có email, số tài khoản ngân hàng, mã số thuế, và không
          có dữ liệu nào từ Google Drive.
        </li>
      </ul>
      <p>
        Khi bạn tạo liên kết xem công khai một kỳ quỹ, chỉ thông tin tổng hợp của kỳ đó được hiển thị, và bạn có thể bật
        chế độ ẩn tên, ẩn số tài khoản.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>6. Thu hồi quyền và xóa dữ liệu</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <strong>Ngắt kết nối trong app:</strong> Cài đặt → Sao lưu lên Google Drive → <strong>Ngắt kết nối</strong>. FundHub báo
          Google hủy khóa truy cập và xóa thông tin kết nối trên máy.
        </li>
        <li>
          <strong>Gỡ quyền trong tài khoản Google:</strong> mở{' '}
          <ExternalLink href={GOOGLE_ACCOUNT_CONNECTIONS_URL}>myaccount.google.com/connections</ExternalLink>, chọn
          FundHub, bấm xóa quyền truy cập.
        </li>
        <li>
          Sau khi ngắt kết nối, các tệp đã lưu vẫn nằm trong Drive của bạn. Bạn có thể xóa thư mục FundHub trên Drive bất
          cứ lúc nào.
        </li>
        <li>
          Muốn xóa dữ liệu sổ quỹ và thông tin sao lưu trên máy chủ FundHub, hãy gửi email tới <ContactEmailLink />. Muốn xóa tệp chờ trên
          máy, hãy xóa dữ liệu trang web FundHub trong trình duyệt.
        </li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>7. Quyền của bạn</h2>
      <p>
        Bạn có thể xuất toàn bộ dữ liệu sổ quỹ (Excel, JSON), sửa hồ sơ cá nhân, ẩn danh thành viên hoặc lưu trữ quỹ do
        mình làm chủ bất cứ lúc nào trong phần <strong>Cài đặt</strong>.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>8. Thay đổi chính sách</h2>
      <p>
        Khi FundHub thêm tính năng dùng dữ liệu theo cách mới, chúng tôi cập nhật trang này và ngày "Cập nhật lần cuối" ở
        đầu trang trước khi tính năng đó chạy.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>9. Liên hệ</h2>
      <p>
        Có câu hỏi về dữ liệu của bạn, hay muốn xóa dữ liệu, hãy gửi email tới <ContactEmailLink />.
      </p>
    </section>
  </div>
);

const PrivacyPolicyEn: React.FC = () => (
  <div className="space-y-6">
    <section className="space-y-2 rounded-2xl bg-slate-50 border border-slate-200 p-4">
      <h2 className={h2Class}>Summary</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>FundHub uses your data only to run your ledger and the features you turn on.</li>
        <li>
          If you connect Google Drive, FundHub <strong>can only see files that FundHub itself created</strong> in your
          Drive. It cannot see your other Drive files.
        </li>
        <li>We do not sell your data and do not use it for advertising.</li>
        <li>You can disconnect Drive at any time in Settings or in your Google Account.</li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>1. Information We Collect</h2>
      <p>
        <strong>When you sign in with Google:</strong> we receive your account ID, display name, email address and
        profile picture to identify you.
      </p>
      <p>
        <strong>Data you enter:</strong> fund names, member lists, income, expense and advance entries, VietQR payout
        details, receipt file names and activity history.
      </p>
      <p>
        <strong>On-device mode (no sign-in):</strong> your ledger data stays on your device and is not sent to our
        servers.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>2. Google Drive Data (only if you connect)</h2>
      <p>
        Backing up to Google Drive is optional. When you tap <strong>Connect Google Drive</strong>, FundHub asks for one
        permission:
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <code className="text-xs bg-slate-100 px-1 rounded">drive.file</code>: see and manage{' '}
          <strong>only the files and folders FundHub creates</strong> in your Drive.
        </li>
      </ul>
      <p>With this permission, FundHub:</p>
      <ul className="list-disc pl-5 space-y-1">
        <li>Reads your Drive account email and name, to show "Connected as …" in Settings.</li>
        <li>Creates a <strong>FundHub</strong> folder with subfolders per fund and per month.</li>
        <li>Uploads receipt files you attach to transactions (.pdf, .xml, .png, .jpg).</li>
        <li>
          If you turn on automatic data backup: uploads ledger backups (.json files), and deletes older FundHub-created
          backups according to the retention schedule shown in Settings.
        </li>
        <li>
          Reads back files FundHub created when you ask it to: opening a receipt, downloading all receipts as a ZIP,
          listing backups, restoring data.
        </li>
      </ul>
      <p>
        FundHub does <strong>not</strong> view, read, change or delete any other file in your Drive, and never shares
        files with anyone. Files FundHub creates are private to you by default.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>3. How We Use Google Data</h2>
      <p>
        Data received from Google is used only to provide the features you see in the app: sign-in, receipt backup, and
        ledger backup and restore. We do <strong>not</strong>:
      </p>
      <ul className="list-disc pl-5 space-y-1">
        <li>sell your Google data or use it for advertising;</li>
        <li>use Google data to determine creditworthiness or for lending purposes;</li>
        <li>use Google Drive data to train artificial intelligence (AI) models;</li>
        <li>send files or content from Google Drive to the AI Assistant or any AI service;</li>
        <li>
          let humans read your Google data, unless you agree, it is needed for security purposes, or the law requires
          it.
        </li>
      </ul>
      <p className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-sky-900">
        FundHub's use and transfer to any other app of information received from Google APIs will adhere to the{' '}
        <ExternalLink href={GOOGLE_USER_DATA_POLICY_URL}>Google API Services User Data Policy</ExternalLink>, including
        the Limited Use requirements.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>4. Where Data Is Stored</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <strong>Receipt and backup files:</strong> in your own Google Drive. FundHub servers keep no copy of these
          files.
        </li>
        <li>
          <strong>Backup details linked to a transaction</strong> (stored in Google Firebase with the ledger): the Drive
          file ID, a link to open it, the file name, the name of the person who backed it up, and the time. Members of the
          same fund can see these details, for example "Receipt is in Lan's Drive". Whether they can open the file depends
          on that person's Drive sharing settings.
        </li>
        <li>
          <strong>On your device:</strong> the connected Drive email, the FundHub folder ID, your data backup settings and
          last backup time, and receipt files waiting to upload (removed once uploaded).
        </li>
        <li>
          <strong>Google Drive access token:</strong> kept in memory only while the app is open, and expires after about
          one hour. It is never saved and never sent to FundHub servers. Files go straight from your browser to Drive.
        </li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>5. Sharing With Others</h2>
      <p>We only use the providers needed to run the app:</p>
      <ul className="list-disc pl-5 space-y-1">
        <li>Google Firebase: sign-in and ledger storage.</li>
        <li>Vercel: hosting the FundHub website.</li>
        <li>
          Groq: only when you use the AI Assistant or speak to add a transaction quickly. The app sends your question or
          your spoken words (as text) with a summary of the open fund (fund name, member display names, transaction titles
          and amounts) to answer you or pre-fill the entry. The summary contains no emails, bank account
          numbers or tax codes, and no data from Google Drive.
        </li>
      </ul>
      <p>
        When you create a public link for a fund cycle, only that cycle's summary is shown, and you can hide names and
        account numbers.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>6. Revoking Access and Deleting Data</h2>
      <ul className="list-disc pl-5 space-y-1">
        <li>
          <strong>Disconnect in the app:</strong> Settings → Back up to Google Drive → <strong>Disconnect</strong>. FundHub asks
          Google to revoke the access token and clears the connection details on your device.
        </li>
        <li>
          <strong>Remove access in your Google Account:</strong> open{' '}
          <ExternalLink href={GOOGLE_ACCOUNT_CONNECTIONS_URL}>myaccount.google.com/connections</ExternalLink>, choose
          FundHub, and remove access.
        </li>
        <li>
          After disconnecting, saved files stay in your Drive. You can delete the FundHub folder in Drive at any time.
        </li>
        <li>
          To delete your ledger data and backup details from FundHub servers, email <ContactEmailLink />. To delete files waiting on your
          device, clear the FundHub site data in your browser.
        </li>
      </ul>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>7. Your Rights</h2>
      <p>
        You can export all your ledger data (Excel, JSON), update your profile, anonymize members, or archive funds you
        own at any time from <strong>Settings</strong>.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>8. Changes to This Policy</h2>
      <p>
        When FundHub adds a feature that uses data in a new way, we update this page and the "Last updated" date at the
        top before that feature goes live.
      </p>
    </section>

    <section className="space-y-2">
      <h2 className={h2Class}>9. Contact</h2>
      <p>
        For questions about your data or to ask us to delete it, email <ContactEmailLink />.
      </p>
    </section>
  </div>
);

export const PrivacyPolicyContent: React.FC<{ lang: Lang }> = ({ lang }) =>
  lang === 'vi' ? <PrivacyPolicyVi /> : <PrivacyPolicyEn />;
