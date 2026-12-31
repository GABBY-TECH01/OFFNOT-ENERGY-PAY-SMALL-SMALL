import React, { useEffect, useMemo, useState } from 'react';
import { Mail, Phone } from 'lucide-react';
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
import {
  captureReferralCodeFromUrl,
  clearStoredReferralCode,
  normalizeClientReferralCode,
  setStoredReferralCode,
} from '../utils/referralStorage';
import { sanitizeAssetImageUrl, sanitizePhone, sanitizeSingleLine } from '../utils/sanitize';

interface WaitlistLandingPageProps {
  onNavigate: (route: PageRoute, section?: string) => void;
}

interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  expired: boolean;
}

function parseLaunchTargetMs(dateStr?: string, timeStr?: string): number {
  const cleanDate =
    typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
      ? dateStr.trim()
      : '2026-12-20';
  const cleanTime =
    typeof timeStr === 'string' && /^\d{2}:\d{2}$/.test(timeStr.trim())
      ? timeStr.trim()
      : '09:00';
  // Nigeria Standard Time (WAT = UTC+01:00)
  const parsed = Date.parse(`${cleanDate}T${cleanTime}:00+01:00`);
  if (Number.isFinite(parsed)) return parsed;
  return Date.parse('2026-12-20T09:00:00+01:00');
}

function computeCountdown(targetMs: number, nowMs: number): CountdownParts {
  const diff = Math.max(0, targetMs - nowMs);
  if (diff <= 0) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true };
  }
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds, expired: false };
}

function padTwo(n: number): string {
  return String(Math.max(0, n)).padStart(2, '0');
}

export function WaitlistLandingPage({ onNavigate }: WaitlistLandingPageProps) {
  const { user, profile } = useAuth();
  const { storeSettings, logoUrl } = useStore();
  const effectiveLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);

  const [name, setName] = useState(profile?.displayName || user?.displayName || '');
  const [email, setEmail] = useState(profile?.email || user?.email || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [accountType, setAccountType] = useState<AccountPricingType>('end_user');
  const [referralCode, setReferralCode] = useState(() => captureReferralCodeFromUrl());
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verificationStep, setVerificationStep] = useState<{
    email: string;
    verificationToken: string;
    expiresInMinutes: number;
  } | null>(null);
  const [verificationCode, setVerificationCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [result, setResult] = useState<{
    emailStatus: string;
    smsStatus: string;
    emailNote?: string;
    smsNote?: string;
    accountCreatedWithPassword: boolean;
  } | null>(null);

  const isPaused = storeSettings.storeStatus === 'PAUSED';
  const plannedDate = storeSettings.scheduledLaunchDate || '2026-12-20';
  const plannedTime = storeSettings.scheduledLaunchTime || '09:00';
  const announcement =
    storeSettings.launchAnnouncement ||
    'Join the OFFNOT ENERGY waitlist for genuine inverters, lithium & tubular batteries, solar panels, and pay-small-small plans up to 1 year.';
  const branches =
    storeSettings.branches && storeSettings.branches.length > 0
      ? storeSettings.branches
      : OFFICIAL_BRANCHES;

  const launchTargetMs = useMemo(
    () => parseLaunchTargetMs(plannedDate, plannedTime),
    [plannedDate, plannedTime]
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setResendCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendCooldown]);

  const countdown = useMemo(
    () => computeCountdown(launchTargetMs, nowMs),
    [launchTargetMs, nowMs]
  );

  const validateInitialFields = (): {
    cleanName: string;
    cleanEmail: string;
    cleanPhone: string;
  } | null => {
    const cleanName = sanitizeSingleLine(name, 120);
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = sanitizePhone(phone);

    if (cleanName.length < 2) {
      setError('Please enter your full name.');
      return null;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return null;
    }
    if (isOfficialStaffEmail(cleanEmail)) {
      setError(
        'This email address cannot join the customer waitlist. Please sign in on the Login page.'
      );
      return null;
    }
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid phone / WhatsApp number (at least 10 digits).');
      return null;
    }
    if (
      !password ||
      password.length < 8 ||
      !/[A-Za-z]/.test(password) ||
      !/\d/.test(password)
    ) {
      setError('Please create a password (at least 8 characters with both letters and numbers).');
      return null;
    }
    if (!ageConfirmed) {
      setError('Please confirm that you are at least 18 years old to join the waitlist.');
      return null;
    }
    if (!acceptedTerms) {
      setError('Please accept our Privacy Policy and Terms & Conditions to join the waitlist.');
      return null;
    }
    return { cleanName, cleanEmail, cleanPhone };
  };

  const requestVerificationCode = async () => {
    if (busy) return;
    setError('');
    const parsed = validateInitialFields();
    if (!parsed) return;

    setBusy(true);
    try {
      const cleanReferralCode = normalizeClientReferralCode(referralCode);
      const res = await fetch('/api/waitlist/request-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: parsed.cleanName,
          email: parsed.cleanEmail,
          phone: parsed.cleanPhone,
          password,
          ageConfirmed: true,
          marketingOptIn,
          ...(cleanReferralCode ? { referralCode: cleanReferralCode } : {}),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        email?: string;
        verificationToken?: string;
        expiresInMinutes?: number;
        message?: string;
      };
      if (!res.ok || !payload.ok || !payload.verificationToken) {
        throw new Error(
          payload.message || 'Unable to send verification code to your email right now.'
        );
      }
      setVerificationStep({
        email: payload.email || parsed.cleanEmail,
        verificationToken: payload.verificationToken,
        expiresInMinutes: payload.expiresInMinutes || 15,
      });
      setVerificationCode('');
      setResendCooldown(30);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to send email verification code right now.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestVerificationCode();
  };

  const handleVerifyAndRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !verificationStep) return;
    setError('');

    const parsed = validateInitialFields();
    if (!parsed) return;

    const cleanCode = verificationCode.replace(/\D/g, '').slice(0, 6);
    if (cleanCode.length !== 6) {
      setError('Please enter the 6-digit verification code sent to your email.');
      return;
    }

    setBusy(true);
    try {
      const cleanReferralCode = normalizeClientReferralCode(referralCode);
      const res = await fetch('/api/waitlist/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: parsed.cleanName,
          email: verificationStep.email,
          phone: parsed.cleanPhone,
          accountType,
          password,
          verificationCode: cleanCode,
          verificationToken: verificationStep.verificationToken,
          ageConfirmed: true,
          marketingOptIn,
          ...(cleanReferralCode ? { referralCode: cleanReferralCode } : {}),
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
        throw new Error(payload.message || 'Unable to verify code and join waitlist right now.');
      }

      clearStoredReferralCode();
      setResult({
        emailStatus: payload.emailDelivery?.status || 'SENT',
        smsStatus: payload.smsDelivery?.status || 'QUEUED',
        emailNote: payload.emailDelivery?.error,
        smsNote: payload.smsDelivery?.error,
        accountCreatedWithPassword: Boolean(payload.accountCreatedWithPassword),
      });
      setVerificationStep(null);
      setVerificationCode('');
      setReferralCode('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete verification right now.');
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
            <div className="rounded-2xl overflow-hidden bg-white p-1 shadow-sm inline-flex items-center justify-center shrink-0">
              <img
                src={effectiveLogo}
                alt="OFFNOT ENERGY"
                className="h-11 w-auto rounded-xl object-contain"
              />
            </div>
            <p className="text-sm sm:text-base font-extrabold tracking-wide truncate">
              <span className="text-emerald-400">OFFNOT</span>{' '}
              <span className="text-orange-500">ENERGY</span>
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('auth')}
              className="px-4 py-2 rounded-lg border border-white/25 text-xs font-bold text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              {user ? 'My Account' : 'Login'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero + Waitlist Form */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        {/* Left Copy */}
        <div className="lg:col-span-6 space-y-6">
          {isPaused && (
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Store Temporarily Paused
            </p>
          )}

          <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight tracking-tight">
            <span className="text-emerald-400">OFFNOT</span>{' '}
            <span className="text-orange-500">ENERGY</span>{' '}
            <span className="text-white">
              {isPaused ? 'Online Checkout Is Temporarily Paused' : 'Online Store Is Coming Soon'}
            </span>
          </h1>

          <p className="text-base sm:text-lg text-slate-200 leading-relaxed">{announcement}</p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {/* Launch Countdown */}
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 space-y-3">
              <p className="text-xs font-semibold text-emerald-300">
                Launch Countdown
              </p>
              {countdown.expired ? (
                <p className="text-sm font-bold text-white">
                  Launching Soon ({plannedDate})
                </p>
              ) : (
                <div className="grid grid-cols-4 gap-2 text-center">
                  <div className="rounded-lg bg-slate-900/70 py-2 px-1">
                    <p className="text-base sm:text-lg font-extrabold font-mono-num text-white leading-tight">
                      {padTwo(countdown.days)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-400 uppercase mt-0.5">Days</p>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 py-2 px-1">
                    <p className="text-base sm:text-lg font-extrabold font-mono-num text-white leading-tight">
                      {padTwo(countdown.hours)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-400 uppercase mt-0.5">Hrs</p>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 py-2 px-1">
                    <p className="text-base sm:text-lg font-extrabold font-mono-num text-white leading-tight">
                      {padTwo(countdown.minutes)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-400 uppercase mt-0.5">Min</p>
                  </div>
                  <div className="rounded-lg bg-slate-900/70 py-2 px-1">
                    <p className="text-base sm:text-lg font-extrabold font-mono-num text-orange-400 leading-tight">
                      {padTwo(countdown.seconds)}
                    </p>
                    <p className="text-[10px] font-medium text-slate-400 uppercase mt-0.5">Sec</p>
                  </div>
                </div>
              )}
              <p className="text-xs text-slate-300 font-mono-num">
                Launch Date: {plannedDate}
              </p>
            </div>

            {/* Pay Small-Small Summary */}
            <div className="rounded-xl border border-white/10 bg-white/[0.04] p-4 flex flex-col justify-between space-y-2">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-orange-300">
                  Pay Small-Small (Up to 1 Year)
                </p>
                <p className="text-sm sm:text-base font-bold text-white">1–12 Months · 1–52 Weeks</p>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Genuine Solar Systems, Inverters, Batteries &amp; Accessories.
              </p>
            </div>
          </div>

          {/* Physical Branches */}
          <div className="pt-4 border-t border-white/10 space-y-3">
            <p className="text-xs font-semibold text-emerald-300">
              Our Branches
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              {branches.map((branch) => (
                <div key={branch.id} className="space-y-1">
                  <p className="font-bold text-white">{branch.name}</p>
                  <p className="text-slate-300 leading-relaxed">{branch.address}</p>
                  <p className="font-mono-num font-semibold text-emerald-300 flex items-center gap-1.5 pt-0.5">
                    <Phone className="w-3 h-3 shrink-0" /> {branch.phone}
                  </p>
                </div>
              ))}
            </div>
            <div className="text-xs text-slate-300 flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1">
              <span className="inline-flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                Customer Service:{' '}
                <strong className="font-mono-num text-white">{OFFICIAL_CUSTOMER_SERVICE_PHONE}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <strong className="text-white">{OFFICIAL_COMPANY_EMAIL}</strong>
              </span>
            </div>
          </div>
        </div>

        {/* Right Form Card */}
        <div className="lg:col-span-6">
          <div className="rounded-2xl bg-white text-slate-900 p-6 sm:p-8 shadow-2xl border border-slate-200">
            {result ? (
              <div className="space-y-4 text-center py-4">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Email Verified &amp; Waitlist Confirmed
                </p>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                  Welcome to the OFFNOT ENERGY Waitlist!
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Your email is verified and your account and password are saved. As soon as our
                  online store is officially published, you can sign in with your email and password
                  to start shopping.
                </p>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-left text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Mail className="w-4 h-4 text-emerald-700 shrink-0" />
                      Welcome Email Notification
                    </span>
                    <span
                      className={`font-bold px-2 py-0.5 rounded ${
                        result.emailStatus === 'SENT'
                          ? 'bg-emerald-100 text-emerald-800'
                          : result.emailStatus === 'FAILED'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {result.emailStatus}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                      <Phone className="w-4 h-4 text-emerald-700 shrink-0" />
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
                  {result.emailNote && (
                    <p className="text-[11px] text-red-600 pt-1">
                      Welcome email detail: {result.emailNote}
                    </p>
                  )}
                  {!result.emailNote && result.smsNote && (
                    <p className="text-[11px] text-slate-500 pt-1">
                      Launch SMS notifications are queued for launch day.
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
            ) : verificationStep ? (
              <form onSubmit={handleVerifyAndRegister} className="space-y-4">
                <div>
                  <p className="text-xs font-semibold text-emerald-700 mb-1">
                    Step 2 of 2 · Email Verification
                  </p>
                  <h2 className="text-xl font-extrabold text-slate-900">
                    Verify Your Email Address
                  </h2>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    We sent a 6-digit verification code to{' '}
                    <strong className="text-slate-900">{verificationStep.email}</strong>. Check your
                    Inbox or Spam folder and enter the code below within{' '}
                    {verificationStep.expiresInMinutes} minutes.
                  </p>
                </div>

                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                    {error}
                  </div>
                )}

                <div>
                  <label htmlFor="waitlist-otp-code" className="block text-xs font-semibold text-slate-700 mb-1">
                    6-Digit Verification Code *
                  </label>
                  <input
                    id="waitlist-otp-code"
                    required
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={verificationCode}
                    onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit code"
                    className="w-full px-3.5 py-3 rounded-lg border border-slate-300 text-center text-lg font-extrabold tracking-[0.35em] font-mono-num text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy || verificationCode.length !== 6}
                  className="w-full py-3.5 rounded-xl bg-emerald-700 text-white text-sm font-extrabold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer shadow-sm"
                >
                  {busy ? 'Verifying Email...' : 'Verify & Complete Registration'}
                </button>

                <div className="flex items-center justify-between text-xs pt-1">
                  <button
                    type="button"
                    disabled={busy || resendCooldown > 0}
                    onClick={() => void requestVerificationCode()}
                    className="font-bold text-emerald-700 hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {resendCooldown > 0 ? `Resend code in ${resendCooldown}s` : 'Resend verification code'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setVerificationStep(null);
                      setVerificationCode('');
                      setError('');
                    }}
                    className="font-semibold text-slate-500 hover:text-slate-800 hover:underline cursor-pointer"
                  >
                    Change email
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <h2 className="text-xl font-extrabold text-slate-900">
                    Join the Waitlist
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Register below and verify your email address so we can send your welcome mail and launch updates.
                  </p>
                </div>

                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                    {error}
                  </div>
                )}

                <div>
                  <label htmlFor="waitlist-full-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    id="waitlist-full-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="waitlist-email" className="block text-xs font-semibold text-slate-700 mb-1">
                      Email Address *
                    </label>
                    <input
                      id="waitlist-email"
                      required
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="waitlist-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                      Phone / WhatsApp *
                    </label>
                    <input
                      id="waitlist-phone"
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
                      End Users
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
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="waitlist-password" className="block text-xs font-semibold text-slate-700">
                      Create Account Password *
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      {showPassword ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  <input
                    id="waitlist-password"
                    required
                    minLength={8}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min 8 chars with letter & number"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="waitlist-referral-code"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Referral Code
                  </label>
                  <input
                    id="waitlist-referral-code"
                    type="text"
                    maxLength={32}
                    value={referralCode}
                    onChange={(e) => {
                      const nextVal = e.target.value.toUpperCase();
                      setReferralCode(nextVal);
                      setStoredReferralCode(nextVal);
                    }}
                    placeholder="Enter 5-character code (e.g. K4M9P)"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm text-slate-900 font-mono-num uppercase focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                    Optional — enter a 5-character referral code (or existing OFF-... code) if a staff member or customer referred you.
                  </p>
                </div>

                <div className="space-y-2 text-xs text-slate-600 pt-1">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ageConfirmed}
                      onChange={(e) => setAgeConfirmed(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                    />
                    <span>I confirm that I am at least 18 years old. *</span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptedTerms}
                      onChange={(e) => setAcceptedTerms(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                    />
                    <span>
                      I agree to the{' '}
                      <button
                        type="button"
                        onClick={() => onNavigate('policies', 'privacy')}
                        className="font-bold text-emerald-700 underline cursor-pointer"
                      >
                        Privacy Policy
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        onClick={() => onNavigate('policies', 'terms')}
                        className="font-bold text-emerald-700 underline cursor-pointer"
                      >
                        Terms &amp; Conditions
                      </button>
                      . *
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={marketingOptIn}
                      onChange={(e) => setMarketingOptIn(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                    />
                    <span>
                      Optional: Send me OFFNOT ENERGY solar promotions and launch announcements.
                    </span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3.5 rounded-xl bg-emerald-700 text-white text-sm font-extrabold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer shadow-sm"
                >
                  {busy ? 'Sending Verification Code...' : 'Verify Email & Join Waitlist'}
                </button>

                <p className="text-[11px] text-slate-600 text-center leading-relaxed">
                  Creating an account is free. No payment, card, or BVN is required here. We will
                  send a 6-digit verification code to confirm your email before saving your
                  waitlist account.
                </p>
              </form>
            )}
          </div>
        </div>
      </main>

      <footer className="border-t border-white/10 bg-slate-950/75 text-xs text-slate-400">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-2.5">
          <p>© {Math.max(2026, new Date().getFullYear())} OFFNOT ENERGY · Ibadan, Oyo State, Nigeria.</p>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5">
            <button type="button" onClick={() => onNavigate('policies', 'privacy')} className="hover:text-white cursor-pointer">
              Privacy Policy
            </button>
            <button type="button" onClick={() => onNavigate('policies', 'terms')} className="hover:text-white cursor-pointer">
              Terms &amp; Conditions
            </button>
            <button type="button" onClick={() => onNavigate('policies', 'cookies')} className="hover:text-white cursor-pointer">
              Cookie Policy
            </button>
            <button type="button" onClick={() => onNavigate('policies', 'accessibility')} className="hover:text-white cursor-pointer">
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
        </div>
      </footer>
    </div>
  );
}
