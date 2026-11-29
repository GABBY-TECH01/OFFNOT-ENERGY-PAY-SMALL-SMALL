import React from 'react';

export interface SocialLinkItem {
  id: 'facebook' | 'instagram' | 'tiktok' | 'linkedin';
  name: string;
  handle: string;
  url: string;
  ariaLabel: string;
}

export const OFFNOT_SOCIAL_LINKS: SocialLinkItem[] = [
  {
    id: 'facebook',
    name: 'Facebook',
    handle: 'Offnot Energy',
    url: 'https://www.facebook.com/offnotenergy',
    ariaLabel: 'Visit OFFNOT ENERGY on Facebook (Offnot Energy)',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    handle: '@offnot.energy',
    url: 'https://www.instagram.com/offnot.energy?gwpx=MWVpd2JoYzNkb3hpZA==',
    ariaLabel: 'Visit OFFNOT ENERGY on Instagram (@offnot.energy)',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    handle: '@offnot_energy',
    url: 'https://www.tiktok.com/@offnot_energy?_r=1&_t=ZS-9Bixi05FnGO',
    ariaLabel: 'Visit OFFNOT ENERGY on TikTok (@offnot_energy)',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    handle: 'OFFNOT ENERGY',
    url: 'https://www.linkedin.com/in/offnot-energy-a09561426?utm_source=share_via&utm_content=profile&utm_medium=member_android',
    ariaLabel: 'Visit OFFNOT ENERGY on LinkedIn',
  },
];

function SocialBrandLogo({ id, className = 'w-5 h-5' }: { id: SocialLinkItem['id']; className?: string }) {
  if (id === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z" />
      </svg>
    );
  }
  if (id === 'instagram') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (id === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.02-.07Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M6.94 8.5H3.56V19.5H6.94V8.5ZM5.25 3.5C4.14 3.5 3.25 4.39 3.25 5.5C3.25 6.6 4.14 7.5 5.25 7.5C6.35 7.5 7.25 6.6 7.25 5.5C7.25 4.39 6.35 3.5 5.25 3.5ZM20.44 13.02C20.44 9.88 18.76 8.22 16.17 8.22C14.37 8.22 13.48 9.21 13.02 9.93V8.5H9.65C9.7 9.48 9.65 19.5 9.65 19.5H13.02V13.36C13.02 13.02 13.05 12.69 13.15 12.45C13.42 11.78 14.03 11.09 15.07 11.09C16.41 11.09 17.07 12.11 17.07 13.6V19.5H20.44V13.02Z" />
    </svg>
  );
}

const BRAND_BG_CLASS: Record<SocialLinkItem['id'], string> = {
  facebook: 'bg-[#1877F2] text-white hover:bg-[#166FE5]',
  instagram: 'bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white hover:opacity-95',
  tiktok: 'bg-[#010101] text-white border border-slate-700 hover:bg-slate-900',
  linkedin: 'bg-[#0A66C2] text-white hover:bg-[#0958A8]',
};

interface SocialLinksProps {
  variant?: 'icons' | 'cards';
  className?: string;
}

export function SocialLinks({ variant = 'icons', className = '' }: SocialLinksProps) {
  if (variant === 'cards') {
    return (
      <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${className}`}>
        {OFFNOT_SOCIAL_LINKS.map((item) => (
          <a
            key={item.id}
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={item.ariaLabel}
            title={`${item.name}: ${item.handle}`}
            className="group flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 hover:border-emerald-600 dark:hover:border-emerald-500 hover:bg-white dark:hover:bg-slate-900 transition-all shadow-2xs"
          >
            <span
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs transition-transform group-hover:scale-105 ${BRAND_BG_CLASS[item.id]}`}
            >
              <SocialBrandLogo id={item.id} className="w-5 h-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-slate-900 dark:text-white truncate">
                {item.name}
              </span>
              <span className="block text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {item.handle}
              </span>
            </span>
          </a>
        ))}
      </div>
    );
  }

  return (
    <div className={`flex flex-wrap items-center gap-2.5 ${className}`}>
      {OFFNOT_SOCIAL_LINKS.map((item) => (
        <a
          key={item.id}
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={item.ariaLabel}
          title={`${item.name} — ${item.handle}`}
          className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${BRAND_BG_CLASS[item.id]}`}
        >
          <SocialBrandLogo id={item.id} className="w-5 h-5" />
        </a>
      ))}
    </div>
  );
}
