import React from 'react';
import { Loader2 } from 'lucide-react';
import { Lang } from '../types/ledger.ts';

interface GoogleGLogoProps {
  className?: string;
}

/**
 * Official 4-color Google "G" mark per Google Identity Branding Guidelines.
 * Must always sit on a white (#FFFFFF) surface and never be recolored to monochrome.
 */
export const GoogleGLogo: React.FC<GoogleGLogoProps> = ({ className = 'w-[18px] h-[18px]' }) => (
  <svg viewBox="0 0 24 24" className={`${className} shrink-0`} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
    />
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
    />
  </svg>
);

interface GoogleSignInButtonProps {
  lang: Lang;
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: string;
  variant?: 'signin' | 'continue';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
  className?: string;
}

/**
 * Standard Google Sign-In / Continue with Google button following Google's
 * Material 3 Identity Branding Guidelines (#FFFFFF surface, #747775 outline,
 * #1F1F1F label, 4-color "G" mark, and approved phrasing).
 */
export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  lang,
  onClick,
  disabled = false,
  loading = false,
  loadingText,
  variant = 'signin',
  size = 'md',
  fullWidth = false,
  className = '',
}) => {
  const defaultLabel =
    variant === 'continue'
      ? lang === 'vi'
        ? 'Tiếp tục với Google'
        : 'Continue with Google'
      : lang === 'vi'
        ? 'Đăng nhập bằng Google'
        : 'Sign in with Google';

  const activeLoadingText =
    loadingText || (lang === 'vi' ? 'Đang đăng nhập...' : 'Signing in...');

  const sizeClass =
    size === 'sm'
      ? 'h-10 px-3.5 text-xs gap-2'
      : size === 'lg'
        ? 'min-h-[52px] px-5 text-sm gap-3'
        : 'min-h-[44px] px-4 text-sm gap-2.5';

  const displayClass = /\bhidden\b/.test(className) ? '' : 'inline-flex';

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={onClick}
      className={`${fullWidth ? 'w-full' : ''} ${sizeClass} rounded-xl bg-white hover:bg-[#F8F9FA] active:bg-[#F1F3F4] active:scale-[0.985] border border-[#747775]/55 text-[#1F1F1F] font-medium shadow-xs disabled:opacity-55 disabled:pointer-events-none ${displayClass} items-center justify-center whitespace-nowrap transition-all cursor-pointer ${className}`}
    >
      {loading ? (
        <Loader2 className="w-[18px] h-[18px] animate-spin text-[#4285F4] shrink-0" />
      ) : (
        <GoogleGLogo className={size === 'sm' ? 'w-4 h-4' : 'w-[18px] h-[18px]'} />
      )}
      <span>{loading ? activeLoadingText : defaultLabel}</span>
    </button>
  );
};
