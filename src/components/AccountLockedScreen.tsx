import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import type { Lang } from '../types/ledger.ts';
import { useDict } from '../i18n/translations.ts';
import { DEFAULT_SUPPORT_EMAIL } from '../core/moderation.ts';
import { fetchSupportContactEmail } from '../services/supportContact.ts';

interface AccountLockedScreenProps {
  lang: Lang;
  onBack: () => void;
}

/** Màn hình cho người bị quản trị viên khóa tài khoản (tính năng G). */
export const AccountLockedScreen: React.FC<AccountLockedScreenProps> = ({ lang, onBack }) => {
  const t = useDict(lang).moderation;
  const [email, setEmail] = useState(DEFAULT_SUPPORT_EMAIL);

  useEffect(() => {
    let cancelled = false;
    void fetchSupportContactEmail().then((value) => {
      if (!cancelled) setEmail(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [before, after = ''] = t.accountLocked.split('{email}');

  return (
    <main className="min-h-screen bg-[#F5F8FC] flex items-center justify-center p-6">
      <section
        role="alert"
        className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4 text-center"
        data-testid="account-locked"
      >
        <div className="mx-auto w-12 h-12 rounded-full bg-rose-50 flex items-center justify-center">
          <Lock className="w-6 h-6 text-rose-600" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">{t.accountLockedTitle}</h1>
        <p className="text-sm text-slate-700">
          {before}
          <a href={`mailto:${email}`} className="font-semibold text-sky-700 underline break-all">
            {email}
          </a>
          {after}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="h-10 px-5 rounded-xl border border-slate-200 hover:bg-slate-50 text-sm font-semibold text-slate-700"
        >
          {t.backHome}
        </button>
      </section>
    </main>
  );
};
