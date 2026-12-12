import React from 'react';
import { Mail, MapPin, Phone } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import type { PageRoute } from '../types';
import { SocialLinks } from './SocialLinks';
import { sanitizeAssetImageUrl, sanitizeEmail, sanitizePhone } from '../utils/sanitize';

interface FooterProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute, section?: string) => void;
}

export function Footer({ currentRoute, onNavigate }: FooterProps) {
  const { user } = useAuth();
  const { logoUrl, storeSettings } = useStore();
  const showFullFooter = currentRoute === 'home' && !user;
  const copyrightYear = Math.max(2026, new Date().getFullYear());

  const supportPhone = sanitizePhone(storeSettings.supportPhone || '07047053453') || '07047053453';
  const supportEmail = sanitizeEmail(storeSettings.supportEmail || 'offnotenergy@gmail.com') || 'offnotenergy@gmail.com';
  const safeLogoUrl = sanitizeAssetImageUrl(logoUrl, '/assets/offnot-logo.jpg');
  const tagline = storeSettings.companyTagline || 'CLEAN ENERGY, STRONGER TOMORROW.';
  const branches = storeSettings.branches || [];

  const go = (route: PageRoute, section?: string) => {
    onNavigate(route, section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="bg-slate-950 text-slate-300 border-t border-slate-800 no-print">
      {showFullFooter && (
        <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-14 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand Column */}
          <div>
            <div className="inline-block bg-white rounded-xl p-2.5 mb-4">
              <img
                src={safeLogoUrl}
                alt="OFFNOT ENERGY"
                className="h-14 w-auto object-contain"
              />
            </div>
            <p className="text-sm font-semibold text-white mb-1">OFFNOT ENERGY</p>
            <p className="text-xs font-medium text-amber-400 tracking-wide mb-3 uppercase">
              {tagline}
            </p>
            <p className="text-sm text-slate-400 leading-relaxed mb-4">
              Solar energy, inverter systems, batteries, accessories, wholesale &amp; retail
              distribution, and professional installation across Ibadan, Oyo State, and Nigeria.
            </p>
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Connect With Us
              </p>
              <SocialLinks variant="icons" />
            </div>
          </div>

          {/* Navigation Links */}
          <div>
            <h3 className="text-sm font-bold text-white mb-4">Store &amp; Marketplace</h3>
            <ul className="space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => go('packages')} className="hover:text-white cursor-pointer">
                  Solar Packages (Up to 1 Year)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('shop')} className="hover:text-white cursor-pointer">
                  Shop Individual Solar Products
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('how-it-works')} className="hover:text-white cursor-pointer">
                  How Instalments Work (Weekly/Monthly)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('services')} className="hover:text-white cursor-pointer">
                  Our Solar Services
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('account')} className="hover:text-white cursor-pointer">
                  Customer Dashboard &amp; Tracking
                </button>
              </li>
            </ul>
          </div>

          {/* Policies & Support */}
          <div>
            <h3 className="text-sm font-bold text-white mb-4">Policies &amp; Compliance</h3>
            <ul className="space-y-2 text-sm">
              <li>
                <button type="button" onClick={() => go('policies', 'instalment')} className="hover:text-white cursor-pointer">
                  Instalment Payment Terms
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'delivery')} className="hover:text-white cursor-pointer">
                  Delivery &amp; Installation Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'faq')} className="hover:text-white cursor-pointer">
                  Frequently Asked Questions
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'warranty')} className="hover:text-white cursor-pointer">
                  Warranty Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'returns')} className="hover:text-white cursor-pointer">
                  Return &amp; Refund Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'privacy')} className="hover:text-white cursor-pointer">
                  Privacy Policy (NDPA)
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'terms')} className="hover:text-white cursor-pointer">
                  Terms &amp; Conditions
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'cookies')} className="hover:text-white cursor-pointer">
                  Cookie Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => go('policies', 'accessibility')} className="hover:text-white cursor-pointer">
                  Accessibility Statement
                </button>
              </li>
            </ul>
          </div>

          {/* Branches & Contact */}
          <div>
            <h3 className="text-sm font-bold text-white mb-4">Branches &amp; Contact</h3>
            <div className="space-y-3 text-sm text-slate-400">
              <div className="flex items-start gap-2.5">
                <Phone className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-white font-medium">Customer Service: {supportPhone}</p>
                  {branches.length > 0 && (
                    <p className="text-xs">
                      {branches.map((b) => `${b.name}: ${b.phone}`).join(' · ')}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Mail className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <a href={`mailto:${supportEmail}`} className="hover:text-white">
                  {supportEmail}
                </a>
              </div>
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-orange-400 shrink-0 mt-0.5" />
                <div className="space-y-1.5 text-xs">
                  {branches.map((branch) => (
                    <p key={branch.id}>
                      <span className="text-white font-semibold">{branch.label || branch.name}:</span>{' '}
                      {branch.address}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className={showFullFooter ? 'border-t border-slate-800/80' : ''}>
        <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-5 space-y-3 text-xs text-slate-400">
          <div className="flex flex-wrap items-center justify-center sm:justify-between gap-x-4 gap-y-2 border-b border-slate-800/70 pb-3">
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
              <button type="button" onClick={() => go('policies', 'privacy')} className="hover:text-white cursor-pointer">
                Privacy Policy
              </button>
              <button type="button" onClick={() => go('policies', 'terms')} className="hover:text-white cursor-pointer">
                Terms &amp; Conditions
              </button>
              <button type="button" onClick={() => go('policies', 'returns')} className="hover:text-white cursor-pointer">
                Refund Policy
              </button>
              <button type="button" onClick={() => go('policies', 'delivery')} className="hover:text-white cursor-pointer">
                Delivery &amp; Installation
              </button>
              <button type="button" onClick={() => go('policies', 'warranty')} className="hover:text-white cursor-pointer">
                Warranty
              </button>
              <button type="button" onClick={() => go('policies', 'cookies')} className="hover:text-white cursor-pointer">
                Cookie Policy
              </button>
              <button type="button" onClick={() => go('policies', 'accessibility')} className="hover:text-white cursor-pointer">
                Accessibility
              </button>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('offnot-open-cookie-settings'))}
                className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
              >
                Cookie Preferences
              </button>
            </div>
            <span className="text-[11px] text-slate-400">
              Support: <a href={`mailto:${supportEmail}`} className="text-slate-200 hover:underline">{supportEmail}</a> · {supportPhone}
            </span>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2">
            <p>© {copyrightYear} OFFNOT ENERGY · Ibadan, Oyo State, Nigeria. All rights reserved.</p>
            <p className="text-center sm:text-right">
              Strict Policy: Full payment is required prior to delivery and installation on all instalment orders.
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
