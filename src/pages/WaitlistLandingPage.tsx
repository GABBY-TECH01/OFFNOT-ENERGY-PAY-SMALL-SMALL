import React, { useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import type { AccountPricingType, PageRoute } from '../types';
import {
  OFFICIAL_BRANCHES,
  OFFICIAL_COMPANY_EMAIL,
  OFFICIAL_CUSTOMER_SERVICE_PHONE,
} from '../utils/branches';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import { isOfficialStaffEmail } from '../shared/staffIdentity';
import { sanitizeAssetImageUrl, sanitizePhone, sanitizeSingleLine } from '../utils/sanitize';

interface WaitlistLandingPageProps {
  onNavigate: (route: PageRoute) => void;
}

export function WaitlistLandingPage({ onNavigate }: WaitlistLandingPageProps) {
  const { user, profile } = useAuth();
  const { storeSettings, logoUrl } = useStore();
  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);

  const [name, setName] = useState(profile?.displayName || user?.displayName || '');
  const [email, setEmail] = useState(profile?.email || user?.email || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [accountType, setAccountType] = useState<AccountPricingType>('end_user');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{
    emailStatus: string;
    smsStatus: string;
    emailNote?: string;
    smsNote?: string;
    accountCreatedWithPassword: boolean;
  } | null>(null);

  const isPaused = storeSettings.storeStatus === 'PAUSED';
  const plannedDate = storeSettings.scheduledLaunchDate || '2026-12-20';
  const announcement =
    storeSettings.launchAnnouncement ||
    'Join the OFFNOT ENERGY priority launch waitlist for inverters, lithium & tubular batteries, monocrystalline panels, and flexible 1–12 month and 1–52 week payment plans.';
  const branches =
    storeSettings.branches && storeSettings.branches.length > 0
      ? storeSettings.branches
      : OFFICIAL_BRANCHES;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');

    const cleanName = sanitizeSingleLine(name, 120);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = sanitizePhone(phone);

    if (cleanName.length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (isOfficialStaffEmail(cleanEmail)) {
      setError(
        'Official @offnotenergy.com accounts are OFFNOT ENERGY staff logins. Please use Staff Login instead of customer waitlist registration.'
      );
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid phone / WhatsApp number (at least 10 digits).');
      return;
    }
    if (password && (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password))) {
      setError('Password must be at least 8 characters and include both letters and numbers.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/waitlist/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          accountType,
          password: password || undefined,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        accountCreatedWithPassword?: boolean;
        emailDelivery?: { status?: string; error?: string };
        smsDelivery?: { status?: string; error?: string };
      };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.message || 'Unable to register on waitlist right now.');
      }

      setResult({
        emailStatus: payload.emailDelivery?.status || 'QUEUED',
        smsStatus: payload.smsDelivery?.status || 'QUEUED',
        emailNote: payload.emailDelivery?.error,
        smsNote: payload.smsDelivery?.error,
        accountCreatedWithPassword: Boolean(payload.accountCreatedWithPassword),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-emerald-950 to-slate-950 text-white flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-white/10 bg-slate-950/60 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={effectiveLogo}
              alt="OFFNOT ENERGY"
              className="h-11 w-auto rounded-lg bg-white p-1 object-contain shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-extrabold tracking-wide truncate">
                OFFNOT ENERGY
              </p>
              <p className="text-[11px] font-semibold text-emerald-300 tracking-wider uppercase truncate">
                Clean Energy, Stronger Tomorrow
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="px-3.5 py-2 rounded-lg border border-white/20 text-xs font-bold text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {user ? 'My Account' : 'Customer / Staff Login'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero + Waitlist Form */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Left Copy */}
        <div className="lg:col-span-6 space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-xs font-extrabold uppercase tracking-wider">
            <Sparkles className="w-3.5 h-3.5" />
            {isPaused ? 'Store Temporarily Paused for Maintenance' : 'Official Online Store Launch Waitlist'}
          </div>

          <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight">
            {isPaused
              ? 'OFFNOT ENERGY Online Checkout Is Temporarily Paused'
              : 'OFFNOT ENERGY Online Store Is Coming Soon'}
          </h1>

          <p className="text-base sm:text-lg text-slate-200 leading-relaxed">{announcement}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-2">
            <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-1">
              <p className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                <Calendar className="w-4 h-4" />
                Planned Launch Window
              </p>
              <p className="text-sm font-extrabold font-mono-num text-white">{plannedDate}</p>
              <p className="text-xs text-slate-300">
                Live SMS &amp; Email alert sent immediately when management clicks Publish Store.
              </p>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/5 p-4 space-y-1">
              <p className="text-xs font-bold text-orange-300 flex items-center gap-1.5">
                <Sun className="w-4 h-4" />
                Pay Small-Small (Up to 1 Year)
              </p>
              <p className="text-sm font-extrabold text-white">1–12 Months · 1–52 Weeks</p>
              <p className="text-xs text-slate-300">
                Genuine solar systems, official <span className="font-mono-num">RCP-*</span> receipts &amp; PDF downloads.
              </p>
            </div>
          </div>

          {/* Physical Branches */}
          <div className="rounded-2xl border border-white/10 bg-white/5 p-4 sm:p-5 space-y-3">
            <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
              <Building2 className="w-4 h-4" />
              Need Solar Equipment Immediately? Visit Our Ibadan Branches
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {branches.map((branch) => (
                <div key={branch.id} className="rounded-lg bg-slate-900/70 border border-white/10 p-3 space-y-1">
                  <p className="font-bold text-white">{branch.name}</p>
                  <p className="text-slate-300">{branch.address}</p>
                  <p className="font-mono-num font-bold text-emerald-300 flex items-center gap-1">
                    <Phone className="w-3 h-3" /> {branch.phone}
                  </p>
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-300 flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
              <span className="inline-flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-emerald-300" />
                Customer Service:{' '}
                <strong className="font-mono-num text-white">{OFFICIAL_CUSTOMER_SERVICE_PHONE}</strong>
              </span>
              <span className="inline-flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-emerald-300" />
                <strong className="text-white">{OFFICIAL_COMPANY_EMAIL}</strong>
              </span>
            </p>
          </div>
        </div>

        {/* Right Form Card */}
        <div className="lg:col-span-6">
          <div className="rounded-2xl bg-white text-slate-900 p-6 sm:p-8 shadow-2xl border border-slate-200">
            {result ? (
              <div className="space-y-4 text-center py-4">
                <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                  You Are on the OFFNOT ENERGY Launch List!
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Your details have been saved. As soon as the OFFNOT ENERGY store goes LIVE, your
                  account activates automatically — no need to re-register.
                </p>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-left text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Mail className="w-4 h-4 text-emerald-700" />
                      Welcome Email Notification
                    </span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded ${
                        result.emailStatus === 'SENT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {result.emailStatus}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <MessageCircle className="w-4 h-4 text-emerald-700" />
                      Welcome SMS Notification
                    </span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded ${
                        result.smsStatus === 'SENT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {result.smsStatus}
                    </span>
                  </div>
                  {(result.emailNote || result.smsNote) && (
                    <p className="text-[11px] text-slate-500 pt-1">
                      Queued alerts are held in our launch dispatch queue and will automatically go
                      out with your official store link at launch.
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setResult(null)}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                >
                  Register Another Contact
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <h2 className="text-xl font-extrabold text-slate-900">
                    Join the Priority Launch Waitlist
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Get notified instantly by Email &amp; SMS on official launch day. Your waitlist
                    profile becomes your active customer account seamlessly.
                  </p>
                </div>

                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                    {error}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Address *
                    </label>
                    <input
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Phone / WhatsApp *
                    </label>
                    <input
                      required
                      type="tel"
                      minLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g. 08031234567"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 font-mono-num focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-700 mb-1.5">Account Interest</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setAccountType('end_user')}
                      className={`py-2.5 px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                        accountType === 'end_user'
                          ? 'bg-emerald-700 border-emerald-700 text-white'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Home / Business Buyer
                    </button>
                    <button
                      type="button"
                      onClick={() => setAccountType('installer')}
                      className={`py-2.5 px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                        accountType === 'installer'
                          ? 'bg-orange-600 border-orange-600 text-white'
                          : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      Solar Installer / Dealer
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Set Account Password (Optional — saves time at launch)
                  </label>
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars with letter & number (optional)"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3.5 rounded-xl bg-emerald-700 text-white text-sm font-extrabold hover:bg-emerald-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                >
                  <ShieldCheck className="w-4 h-4" />
                  {busy ? 'Registering on Waitlist...' : 'Notify Me When Store Launches'}
                </button>

                <p className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-1">
                  <Lock className="w-3 h-3" />
                  OFFNOT ENERGY protects your contact details strictly for store launch &amp; order updates.
                </p>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
