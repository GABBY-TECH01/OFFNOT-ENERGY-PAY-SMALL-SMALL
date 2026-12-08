import React from 'react';
import { useStore } from '../context/StoreContext';
import type { SocialLinkConfig } from '../types';
import { sanitizeHttpUrl } from '../utils/sanitize';

type PlatformId = SocialLinkConfig['platform'];

function SocialBrandLogo({
  platform,
  className = 'w-5 h-5',
}: {
  platform: PlatformId;
  className?: string;
}) {
  if (platform === 'facebook') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5Z" />
      </svg>
    );
  }
  if (platform === 'instagram') {
    return (
      <svg
        viewBox="0 0 24 24"
        className={className}
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2.5" y="2.5" width="19" height="19" rx="5.5" />
        <circle cx="12" cy="12" r="4.2" />
        <circle cx="17.5" cy="6.5" r="1.1" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (platform === 'tiktok') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1V9.01a6.27 6.27 0 0 0-.79-.05 6.34 6.34 0 0 0-6.34 6.34 6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.69a8.18 8.18 0 0 0 4.78 1.52V6.76a4.85 4.85 0 0 1-1.02-.07Z" />
      </svg>
    );
  }
  if (platform === 'twitter') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    );
  }
  if (platform === 'youtube') {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
        <path d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.51 3.5 12 3.5 12 3.5s-7.51 0-9.38.55A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.87.55 9.38.55 9.38.55s7.51 0 9.38-.55a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81ZM9.55 15.57V8.43L15.82 12l-6.27 3.57Z" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" fill="currentColor">
      <path d="M6.94 8.5H3.56V19.5H6.94V8.5ZM5.25 3.5C4.14 3.5 3.25 4.39 3.25 5.5C3.25 6.6 4.14 7.5 5.25 7.5C6.35 7.5 7.25 6.6 7.25 5.5C7.25 4.39 6.35 3.5 5.25 3.5ZM20.44 13.02C20.44 9.88 18.76 8.22 16.17 8.22C14.37 8.22 13.48 9.21 13.02 9.93V8.5H9.65C9.7 9.48 9.65 19.5 9.65 19.5H13.02V13.36C13.02 13.02 13.05 12.69 13.15 12.45C13.42 11.78 14.03 11.09 15.07 11.09C16.41 11.09 17.07 12.11 17.07 13.6V19.5H20.44V13.02Z" />
    </svg>
  );
}

const BRAND_BG_CLASS: Record<PlatformId, string> = {
  facebook: 'bg-[#1877F2] text-white hover:bg-[#166FE5]',
  instagram: 'bg-gradient-to-tr from-[#F58529] via-[#DD2A7B] to-[#8134AF] text-white hover:opacity-95',
  tiktok: 'bg-[#010101] text-white border border-slate-700 hover:bg-slate-900',
  linkedin: 'bg-[#0A66C2] text-white hover:bg-[#0958A8]',
  twitter: 'bg-slate-900 text-white border border-slate-700 hover:bg-black',
  youtube: 'bg-[#FF0000] text-white hover:bg-[#DC0000]',
};

interface SocialLinksProps {
  variant?: 'icons' | 'cards';
  className?: string;
}

export function SocialLinks({ variant = 'icons', className = '' }: SocialLinksProps) {
  const { storeSettings } = useStore();
  const activeLinks = (storeSettings.socialLinks || [])
    .map((item) => ({
      ...item,
      safeUrl: sanitizeHttpUrl(item.url),
    }))
    .filter((item) => item.enabled !== false && Boolean(item.safeUrl));

  if (activeLinks.length === 0) return null;

  if (variant === 'cards') {
    return (
      <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${className}`}>
        {activeLinks.map((item) => (
          <a
            key={item.id}
            href={item.safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Visit OFFNOT ENERGY on ${item.label} (${item.handle})`}
            title={`${item.label}: ${item.handle}`}
            className="group flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 hover:border-emerald-600 dark:hover:border-emerald-500 hover:bg-white dark:hover:bg-slate-900 transition-all shadow-2xs"
          >
            <span
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-xs transition-transform group-hover:scale-105 ${BRAND_BG_CLASS[item.platform] || BRAND_BG_CLASS.linkedin}`}
            >
              <SocialBrandLogo platform={item.platform} className="w-5 h-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-extrabold text-slate-900 dark:text-white truncate">
                {item.label}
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
      {activeLinks.map((item) => (
        <a
          key={item.id}
          href={item.safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Visit OFFNOT ENERGY on ${item.label}`}
          title={`${item.label} — ${item.handle}`}
          className={`w-10 h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${BRAND_BG_CLASS[item.platform] || BRAND_BG_CLASS.linkedin}`}
        >
          <SocialBrandLogo platform={item.platform} className="w-5 h-5" />
        </a>
      ))}
    </div>
  );
}
