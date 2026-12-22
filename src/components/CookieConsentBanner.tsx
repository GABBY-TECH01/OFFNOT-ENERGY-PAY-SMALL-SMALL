import React, { useEffect, useState } from 'react';
import type { PageRoute } from '../types';

export const COOKIE_CONSENT_STORAGE_KEY = 'offnot_cookie_consent_v1';
export const COOKIE_CONSENT_CHANGED_EVENT = 'offnot-cookie-consent-changed';

export interface CookieConsentRecord {
  essential: true;
  preferences: boolean;
  marketing: boolean;
  updatedAt: string;
  version: number;
}

interface CookieConsentBannerProps {
  onNavigate: (route: PageRoute, section?: string) => void;
}

function readStoredConsent(): CookieConsentRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CookieConsentRecord>;
    if (typeof parsed.preferences !== 'boolean' || typeof parsed.marketing !== 'boolean') {
      return null;
    }
    return {
      essential: true,
      preferences: parsed.preferences,
      marketing: parsed.marketing,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      version: 1,
    };
  } catch {
    return null;
  }
}

export function hasPreferencesConsent(): boolean {
  const record = readStoredConsent();
  return Boolean(record?.preferences);
}

export function openCookieSettings(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('offnot-open-cookie-settings'));
}

export function CookieConsentBanner({ onNavigate }: CookieConsentBannerProps) {
  const [visible, setVisible] = useState<boolean>(() => readStoredConsent() === null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [preferences, setPreferences] = useState<boolean>(() => {
    const existing = readStoredConsent();
    return existing ? existing.preferences : true;
  });
  const [marketing, setMarketing] = useState<boolean>(() => {
    const existing = readStoredConsent();
    return existing ? existing.marketing : false;
  });

  useEffect(() => {
    const onOpenSettings = () => {
      const existing = readStoredConsent();
      if (existing) {
        setPreferences(existing.preferences);
        setMarketing(existing.marketing);
      }
      setShowCustomize(true);
      setVisible(true);
    };
    window.addEventListener('offnot-open-cookie-settings', onOpenSettings);
    return () => window.removeEventListener('offnot-open-cookie-settings', onOpenSettings);
  }, []);

  if (!visible) return null;

  const saveConsent = (nextPrefs: boolean, nextMarketing: boolean) => {
    const record: CookieConsentRecord = {
      essential: true,
      preferences: nextPrefs,
      marketing: nextMarketing,
      updatedAt: new Date().toISOString(),
      version: 1,
    };
    try {
      window.localStorage.setItem(COOKIE_CONSENT_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // ignore storage failure
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(COOKIE_CONSENT_CHANGED_EVENT, { detail: record }));
    }
    setPreferences(nextPrefs);
    setMarketing(nextMarketing);
    setShowCustomize(false);
    setVisible(false);
  };

  return (
    <aside
      aria-label="Cookie and storage preferences"
      className="fixed inset-x-0 bottom-14 md:bottom-4 z-50 px-3 sm:px-6 pointer-events-none no-print"
    >
      <div className="max-w-4xl mx-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl p-4 sm:p-5 pointer-events-auto text-slate-900 dark:text-slate-100">
        <div className="flex flex-col gap-3">
          <div className="space-y-1">
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">
              Privacy &amp; Essential Storage Notice
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              OFFNOT ENERGY uses essential browser storage to keep your shopping cart, session
              security, and Paystack checkout state reliable. You may choose whether to allow
              optional preference storage (such as display theme and saved filters) or promotional
              updates in line with the Nigeria Data Protection Act (NDPA).{' '}
              <button
                type="button"
                onClick={() => onNavigate('policies', 'cookies')}
                className="font-bold text-emerald-700 dark:text-emerald-400 underline cursor-pointer"
              >
                Cookie Policy
              </button>
              {' · '}
              <button
                type="button"
                onClick={() => onNavigate('policies', 'privacy')}
                className="font-bold text-emerald-700 dark:text-emerald-400 underline cursor-pointer"
              >
                Privacy Policy
              </button>
            </p>
          </div>

          {showCustomize && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                <p className="font-bold text-slate-900 dark:text-white">Strictly Essential</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                  Always active for login security, cart items, and Paystack verification.
                </p>
              </div>
              <label className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferences}
                  onChange={(e) => setPreferences(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                />
                <span>
                  <strong className="block text-slate-900 dark:text-white">Preferences</strong>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Remembers light/dark mode and browsing preferences.
                  </span>
                </span>
              </label>
              <label className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={marketing}
                  onChange={(e) => setMarketing(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                />
                <span>
                  <strong className="block text-slate-900 dark:text-white">Promotions</strong>
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Allows flash sale alerts and product launch announcements.
                  </span>
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {showCustomize ? (
              <button
                type="button"
                onClick={() => saveConsent(preferences, marketing)}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Save Preferences
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowCustomize(true)}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Customize
              </button>
            )}
            <button
              type="button"
              onClick={() => saveConsent(false, false)}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Essential Only
            </button>
            <button
              type="button"
              onClick={() => saveConsent(true, true)}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-xs font-bold text-white cursor-pointer"
            >
              Accept All
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
