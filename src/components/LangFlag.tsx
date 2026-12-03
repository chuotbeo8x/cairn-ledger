import React from 'react';
import { Lang } from '../types/ledger.ts';

interface LangFlagProps {
  lang: Lang;
  className?: string;
}

/**
 * Crisp inline SVG country flags so Windows/desktop browsers render real flags
 * instead of falling back to plain "VN"/"US" regional indicator text.
 */
export const LangFlag: React.FC<LangFlagProps> = ({ lang, className = 'w-5 h-3.5' }) => {
  if (lang === 'vi') {
    return (
      <svg
        viewBox="0 0 24 16"
        aria-hidden="true"
        className={`${className} inline-block rounded-[3px] ring-1 ring-black/10 shrink-0 overflow-hidden`}
      >
        <rect width="24" height="16" fill="#DA251D" />
        <polygon
          fill="#FFCD00"
          points="12,3.4 13.033,6.579 16.375,6.578 13.671,8.543 14.704,11.721 12,9.757 9.296,11.721 10.329,8.543 7.625,6.578 10.967,6.579"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 16"
      aria-hidden="true"
      className={`${className} inline-block rounded-[3px] ring-1 ring-black/15 shrink-0 overflow-hidden`}
    >
      <rect width="24" height="16" fill="#012169" />
      <path d="M0 0L24 16M24 0L0 16" stroke="#FFFFFF" strokeWidth="3.2" />
      <path d="M0 0L24 16M24 0L0 16" stroke="#C8102E" strokeWidth="1.6" />
      <path d="M12 0V16M0 8H24" stroke="#FFFFFF" strokeWidth="5.2" />
      <path d="M12 0V16M0 8H24" stroke="#C8102E" strokeWidth="3" />
    </svg>
  );
};
