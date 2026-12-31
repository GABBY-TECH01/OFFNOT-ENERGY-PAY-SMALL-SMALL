import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  UserPlus,
} from 'lucide-react';
import { AntiScamNoticeBanner } from '../components/TrustNotices';
import {
  GOOGLE_REDIRECT_PENDING_KEY,
  INTENDED_ROUTE_STORAGE_KEY,
  useAuth,
} from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getAuthRedirectUrl, isSupabaseHydrationPending } from '../lib/supabase';
import { captureReferralCodeFromUrl, normalizeClientReferralCode, setStoredReferralCode } from '../utils/referralStorage';
import type { AccountPricingType, PageRoute } from '../types';
import { INSTALLER_WHATSAPP_GROUP_URL } from '../utils/instalments';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import {
  sanitizeAssetImageUrl,
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
} from '../utils/sanitize';

interface AuthPageProps {
  onNavigate: (route: PageRoute, section?: string) => void;
}

export function AuthPage({ onNavigate }: AuthPageProps) {
  const { logoUrl, storeSettings } = useStore();
  const effectiveLogoUrl = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);
  const {
    user,
    isStaff,
    needsCustomerOnboarding,
    waitlistNotice,
    clearWaitlistNotice,
    accountTypeChoice,
    setInstallerChoice,
    authReady,
    staffLoading,
    supabaseConfigured,
    googleOAuthEnabled,
    passwordRecoveryMode,
    clearPasswordRecoveryMode,
    completePasswordRecovery,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resetPassword,
    resendVerificationEmail,
  } = useAuth();
  const { isInstalled, isInIframe, canDirectInstall, promptInstall } = usePWAInstall();

  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [selectedInstaller, setSelectedInstaller] = useState<boolean>(
    accountTypeChoice === 'installer'
  );
  const [hasPickedInstallerOption, setHasPickedInstallerOption] = useState<boolean>(
    accountTypeChoice !== null
  );
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState(() => captureReferralCodeFromUrl());
  const [password, setPassword] = useState('');
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState('');
  const [joinedInstallerGroup, setJoinedInstallerGroup] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [awaitingEmailConfirmationFor, setAwaitingEmailConfirmationFor] = useState<string | null>(
    null
  );
  const [showPopupBlockedHelp, setShowPopupBlockedHelp] = useState(false);

  const readAndClearIntendedRoute = (): PageRoute | null => {
    try {
      const raw = sessionStorage.getItem(INTENDED_ROUTE_STORAGE_KEY) as PageRoute | null;
      if (raw) {
        sessionStorage.removeItem(INTENDED_ROUTE_STORAGE_KEY);
        return raw;
      }
    } catch {
      // ignore
    }
    return null;
  };

  // Show Supabase recovery/auth link errors (e.g. expired or already-used reset link)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(
      window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash
    );
    const urlErrorDesc =
      searchParams.get('error_description') || hashParams.get('error_description');
    if (!urlErrorDesc) return;
    const urlErrorCode = searchParams.get('error_code') || hashParams.get('error_code') || '';
    const decoded = decodeURIComponent(urlErrorDesc.replace(/\+/g, ' '));
    setMode('reset');
    setError(
      urlErrorCode === 'otp_expired' || decoded.toLowerCase().includes('expired')
        ? 'That password reset link has expired or was already used. Please request a new reset link below.'
        : decoded
    );
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('error');
      url.searchParams.delete('error_code');
      url.searchParams.delete('error_description');
      if (url.hash.includes('error_description=') || url.hash.includes('error=')) {
        url.hash = '';
      }
      window.history.replaceState({}, document.title, url.toString());
    } catch {
      // ignore URL cleanup error
    }
  }, []);

  // Seamless immediate role-based redirect once signed in
  useEffect(() => {
    if (!authReady || !user) return;
    if (passwordRecoveryMode || needsCustomerOnboarding) return;
    if (staffLoading && !isStaff) return;

    try {
      sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {
      // ignore
    }
    const intended = readAndClearIntendedRoute();
    onNavigate(isStaff ? 'admin' : intended || 'home');
  }, [
    authReady,
    staffLoading,
    user,
    isStaff,
    passwordRecoveryMode,
    needsCustomerOnboarding,
    onNavigate,
  ]);

  const switchMode = (nextMode: 'login' | 'register' | 'reset') => {
    setMode(nextMode);
    setError('');
    setInfo('');
    setAwaitingEmailConfirmationFor(null);
    setShowPopupBlockedHelp(false);
  };

  const handleSelectInstallerOption = (isInst: boolean) => {
    setSelectedInstaller(isInst);
    setHasPickedInstallerOption(true);
    void setInstallerChoice(isInst);
  };

  const selectedAccountTypeParam: AccountPricingType | undefined = hasPickedInstallerOption
    ? selectedInstaller
      ? 'installer'
      : 'end_user'
    : undefined;

  if (passwordRecoveryMode) {
    return (
      <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4 shadow-sm">
          <Lock className="w-9 h-9 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white text-center">
            Set Your New Password
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 text-center">
            Choose a strong password (at least 8 characters with letters and numbers).
          </p>
          {error && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-3 text-xs text-red-800 dark:text-red-300">
              {error}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setError('');
              if (newRecoveryPassword !== confirmRecoveryPassword) {
                setError('Passwords do not match.');
                return;
              }
              setLoading(true);
              try {
                await completePasswordRecovery(newRecoveryPassword);
                const intended = readAndClearIntendedRoute();
                onNavigate(isStaff ? 'admin' : intended || 'home');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to update password.');
              } finally {
                setLoading(false);
              }
            }}
            className="space-y-3"
          >
            <div>
              <label htmlFor="auth-recovery-new-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Password
              </label>
              <input
                id="auth-recovery-new-password"
                required
                type="password"
                minLength={8}
                value={newRecoveryPassword}
                onChange={(e) => setNewRecoveryPassword(e.target.value)}
                placeholder="At least 8 chars (letters + numbers)"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="auth-recovery-confirm-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password
              </label>
              <input
                id="auth-recovery-confirm-password"
                required
                type="password"
                minLength={8}
                value={confirmRecoveryPassword}
                onChange={(e) => setConfirmRecoveryPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              {loading ? 'Updating Password...' : 'Save New Password'}
            </button>
            <button
              type="button"
              onClick={clearPasswordRecoveryMode}
              className="w-full py-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Cancel
            </button>
          </form>
        </div>
      </div>
    );
  }

  // Automatic redirect in progress for authenticated users (no intermediate screen)
  if (user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3 shadow-xs">
          <Loader2 className="w-8 h-8 text-emerald-700 dark:text-emerald-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            {needsCustomerOnboarding
              ? 'Completing your account setup...'
              : 'Signing you in to OFFNOT ENERGY...'}
          </p>
        </div>
      </div>
    );
  }

  if (waitlistNotice) {
    return (
      <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4 text-center shadow-sm">
          <img
            src={effectiveLogoUrl}
            alt="OFFNOT ENERGY"
            decoding="async"
            className="h-12 w-auto object-contain mx-auto rounded-lg bg-white p-1"
          />
          <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
          <div className="space-y-2">
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
              Welcome — Store Launching Soon
            </h1>
            <p className="text-sm text-slate-700 dark:text-slate-200">
              Hello <span className="font-bold">{waitlistNotice.name}</span>, welcome to{' '}
              <span className="font-bold text-emerald-700 dark:text-emerald-400">OFFNOT</span>{' '}
              <span className="font-bold text-orange-500">ENERGY</span>. Our online store is currently
              under waitlist and will be launched soon.
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {waitlistNotice.email
                ? `Your account (${waitlistNotice.email}) is saved and ready. `
                : 'Your account is saved and ready. '}
              Once the online store officially launches, you will be notified and able to log in
              to shop and access Pay Small-Small plans.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => {
                clearWaitlistNotice();
                onNavigate('home');
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer transition-colors"
            >
              Back to Waitlist
            </button>
            <button
              type="button"
              onClick={() => {
                clearWaitlistNotice();
                setMode('login');
              }}
              className="flex-1 py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold cursor-pointer transition-colors"
            >
              Back to Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  const formatAuthError = (err: unknown): string => {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();

    if (msg.startsWith('EMBEDDED_IFRAME_OAUTH:')) {
      setShowPopupBlockedHelp(true);
      return msg.replace('EMBEDDED_IFRAME_OAUTH:', '');
    }
    if (lower.includes('popup-closed-by-user') || lower.includes('popup was closed')) {
      return 'Google sign-in window was closed before completing sign-in. Please try again.';
    }
    if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
      return 'Google sign-in is not currently available. Please sign in with your Email and Password.';
    }
    if (lower.includes('email not confirmed')) {
      setAwaitingEmailConfirmationFor(sanitizeEmail(email) || null);
      return 'Your email address has not been confirmed yet. Check your Inbox or Spam folder, or resend the confirmation email below.';
    }
    if (lower.includes('phone not confirmed')) {
      return 'Your account setup requires email sign-in or password reset. Please sign in with your email and password or click "Forgot password?" below.';
    }
    if (lower.includes('phone logins are disabled')) {
      return 'Please sign in with your registered email address and password, or contact OFFNOT ENERGY Support.';
    }
    if (lower.includes('invalid login credentials')) {
      return 'Incorrect login details or password. Please check your credentials or click "Forgot password?" below.';
    }
    if (lower.includes('already registered') || lower.includes('already exists')) {
      return 'An account with this email already exists. Switch to "Sign In" or reset your password.';
    }
    if (
      lower.includes('error sending recovery email') ||
      lower.includes('error sending email') ||
      lower.includes('smtp')
    ) {
      return 'The email service could not send your password reset link right now. Please try again later or contact OFFNOT ENERGY Support.';
    }
    if (lower.includes('redirect') && lower.includes('not allowed')) {
      return 'Password reset link configuration is temporarily blocked. Please contact OFFNOT ENERGY Support.';
    }
    if (
      lower.includes('for security purposes') ||
      lower.includes('over_email_send_rate_limit') ||
      lower.includes('email rate limit') ||
      lower.includes('rate limit') ||
      lower.includes('too many requests')
    ) {
      return 'Too many email or sign-in attempts right now. Please wait a few minutes and try again.';
    }
    if (lower.includes('failed to fetch') || lower.includes('network')) {
      return 'Unable to reach the sign-in service right now. Check your internet connection and try again.';
    }
    return msg;
  };

  const handleGoogle = async () => {
    setError('');
    setInfo('');
    setShowPopupBlockedHelp(false);
    setLoading(true);
    try {
      await signInWithGoogle(selectedAccountTypeParam);
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setAwaitingEmailConfirmationFor(null);
    setShowPopupBlockedHelp(false);
    setLoading(true);
    try {
      const cleanEmail = sanitizeEmail(email);
      if (mode === 'login') {
        const rawLoginId = email.trim();
        const isPhoneId = !rawLoginId.includes('@') && rawLoginId.replace(/\D/g, '').length >= 10;
        await signInWithEmail(
          isPhoneId ? rawLoginId : cleanEmail,
          password,
          selectedAccountTypeParam
        );
      } else if (mode === 'register') {
        const cleanName = sanitizeSingleLine(name, 120);
        const cleanPhone = sanitizePhone(phone);
        if (!cleanName) {
          setError('Please enter your full name.');
          setLoading(false);
          return;
        }
        if (cleanPhone.replace(/\D/g, '').length < 10) {
          setError(
            'Please enter a valid WhatsApp number (at least 10 digits) so our team can reach you on your order.'
          );
          setLoading(false);
          return;
        }
        if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
          setError('Password must be at least 8 characters and include both letters and numbers.');
          setLoading(false);
          return;
        }
        if (selectedInstaller && !joinedInstallerGroup) {
          setError(
            'Installers/Dealers must join the OFFNOT ENERGY Installer Network WhatsApp group and confirm below.'
          );
          setLoading(false);
          return;
        }
        if (!ageConfirmed) {
          setError('Please confirm that you are at least 18 years old to create an account.');
          setLoading(false);
          return;
        }
        if (!acceptedTerms) {
          setError('Please accept our Privacy Policy and Terms & Conditions to create your account.');
          setLoading(false);
          return;
        }
        const cleanReferral = normalizeClientReferralCode(referralCode);
        const res = await registerWithEmail(
          cleanName,
          cleanEmail,
          password,
          cleanPhone,
          selectedInstaller ? 'installer' : 'end_user',
          selectedInstaller ? joinedInstallerGroup : false,
          cleanReferral || undefined,
          marketingOptIn,
          ageConfirmed
        );
        if (res && res.requiresEmailConfirmation) {
          setAwaitingEmailConfirmationFor(cleanEmail);
          setInfo(
            `Account created for ${cleanEmail}. Check your Inbox or Spam folder to confirm your email before signing in.`
          );
          setMode('login');
          setLoading(false);
          return;
        }
        if (res && res.waitlisted) {
          setMode('login');
          setLoading(false);
          return;
        }
      } else {
        if (!cleanEmail) {
          setError('Please enter your registered email address.');
          setLoading(false);
          return;
        }
        await resetPassword(cleanEmail);
        setInfo(
          `Password reset link sent to ${cleanEmail}. Check your Inbox and Spam folder to set your new password.`
        );
      }
    } catch (err) {
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-8 sm:py-12">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-sm">
        <div className="text-center mb-5">
          <img
            src={effectiveLogoUrl}
            alt="OFFNOT ENERGY"
            decoding="async"
            fetchPriority="high"
            className="h-12 w-auto object-contain mx-auto mb-2.5 rounded-lg bg-white p-1"
          />
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
            {mode === 'login'
              ? 'Sign In'
              : mode === 'register'
                ? 'Create Account'
                : 'Reset Password'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'reset'
              ? 'Enter your email address to receive a password reset link'
              : 'OFFNOT ENERGY — Clean Energy, Stronger Tomorrow'}
          </p>
        </div>

        {authReady && !supabaseConfigured && !isSupabaseHydrationPending() && (
          <div className="mb-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
            Sign-in service is temporarily unavailable. Please refresh or try again shortly.
          </div>
        )}

        {/* Compact End User / Installer Toggle */}
        {mode !== 'reset' && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-1.5">
            <button
              type="button"
              onClick={() => {
                handleSelectInstallerOption(false);
                setJoinedInstallerGroup(false);
              }}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                !selectedInstaller
                  ? 'bg-emerald-700 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              End User
            </button>
            <button
              type="button"
              onClick={() => handleSelectInstallerOption(true)}
              className={`flex-1 py-2 px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                selectedInstaller
                  ? 'bg-orange-600 text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Installer
            </button>
          </div>
        )}

        {/* Google Auth — shown ONLY when Google OAuth is enabled in backend configuration */}
        {googleOAuthEnabled === true && mode !== 'reset' && (
          <>
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogle}
              className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              {mode === 'register' ? 'Continue with Google' : 'Sign in with Google'}
            </button>

            <div className="relative flex py-3 items-center">
              <div className="grow border-t border-slate-200 dark:border-slate-800" />
              <span className="shrink mx-3 text-[11px] font-semibold text-slate-600 dark:text-slate-300 uppercase">
                Or Email &amp; Password
              </span>
              <div className="grow border-t border-slate-200 dark:border-slate-800" />
            </div>
          </>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-3 space-y-2 text-xs text-red-800 dark:text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {showPopupBlockedHelp && typeof window !== 'undefined' && (
              <div className="pl-6">
                <a
                  href={getAuthRedirectUrl('/?route=auth')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
                >
                  Open Login in Browser Tab
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>
        )}

        {info && (
          <div className="mb-4 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 p-3 flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{info}</span>
          </div>
        )}

        {awaitingEmailConfirmationFor && (
          <div className="mb-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-700 dark:text-slate-300">
              Didn&apos;t get the email?
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setError('');
                setLoading(true);
                try {
                  await resendVerificationEmail(awaitingEmailConfirmationFor);
                  setInfo(`Confirmation link resent to ${awaitingEmailConfirmationFor}.`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Could not resend confirmation.');
                } finally {
                  setLoading(false);
                }
              }}
              className="font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Resend Link
            </button>
          </div>
        )}

        <>
          <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <>
                  <div>
                    <label htmlFor="auth-full-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Full Name
                    </label>
                    <input
                      id="auth-full-name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Enter your full name"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label htmlFor="auth-phone" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      WhatsApp Number *
                    </label>
                    <input
                      id="auth-phone"
                      required
                      type="tel"
                      minLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="e.g. 08031234567"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  {selectedInstaller && (
                    <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-3 space-y-2 text-xs">
                      <p className="font-bold text-orange-950 dark:text-orange-200 flex items-center gap-1.5">
                        <MessageCircle className="w-4 h-4 text-orange-700 dark:text-orange-400 shrink-0" />
                        Installer Network Group (Required)
                      </p>
                      <a
                        href={INSTALLER_WHATSAPP_GROUP_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800"
                      >
                        Join Installer WhatsApp Group
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <label className="flex items-start gap-2 text-orange-950 dark:text-orange-200 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={joinedInstallerGroup}
                          onChange={(e) => setJoinedInstallerGroup(e.target.checked)}
                          className="mt-0.5 w-4 h-4 accent-emerald-700"
                        />
                        <span>I have joined the Installer Network group</span>
                      </label>
                    </div>
                  )}
                </>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {mode === 'login' ? 'Email Address or Phone Number' : 'Email Address'}
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    id="auth-email"
                    required
                    type={mode === 'login' ? 'text' : 'email'}
                    autoComplete={mode === 'login' ? 'username' : 'email'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      mode === 'login' ? 'you@example.com or 08031234567' : 'you@example.com'
                    }
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {mode !== 'reset' && (
                <div>
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                    <input
                      id="auth-password"
                      required
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      minLength={mode === 'register' ? 8 : 6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        mode === 'register' ? 'At least 8 chars (letters + numbers)' : '••••••••'
                      }
                      className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {mode === 'register' && (
                <>
                  <div>
                    <label
                      htmlFor="auth-referral-code"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Referral Code
                    </label>
                    <input
                      id="auth-referral-code"
                      type="text"
                      maxLength={32}
                      value={referralCode}
                      onChange={(e) => {
                        const nextVal = e.target.value.toUpperCase();
                        setReferralCode(nextVal);
                        setStoredReferralCode(nextVal);
                      }}
                      placeholder="Enter 5-character code (e.g. K4M9P)"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 font-mono-num uppercase"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      Optional — enter a 5-character referral code (or existing OFF-... code) if a staff member or customer referred you.
                    </p>
                  </div>
                  <div className="space-y-2.5 pt-1 text-xs text-slate-600 dark:text-slate-300">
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
                        className="font-bold text-emerald-700 dark:text-emerald-400 underline cursor-pointer"
                      >
                        Privacy Policy
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        onClick={() => onNavigate('policies', 'terms')}
                        className="font-bold text-emerald-700 dark:text-emerald-400 underline cursor-pointer"
                      >
                        Terms &amp; Conditions
                      </button>{' '}
                      (including Paystack payment &amp; order processing notices). *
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
                      Optional: Send me solar flash sale offers, installation tips, and store updates.
                    </span>
                  </label>
                </div>
                </>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2 transition-colors"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  mode === 'register' && <UserPlus className="w-4 h-4" />
                )}
                {loading
                  ? mode === 'reset'
                    ? 'Sending Reset Link...'
                    : mode === 'register'
                      ? 'Creating Account...'
                      : 'Signing in...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : 'Send Reset Link'}
              </button>

              {mode === 'register' && (
                <p className="text-[11px] text-slate-600 dark:text-slate-400 text-center leading-relaxed pt-1">
                  Creating an account is free. No payment, card, or BVN is required here.
                </p>
              )}
            </form>

            <AntiScamNoticeBanner compact className="mt-4" />

            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              {mode === 'login' ? (
                <>
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {storeSettings.storeStatus !== 'LIVE'
                      ? 'New here? Join Waitlist'
                      : 'New customer? Register'}
                  </button>
                  <button
                    type="button"
                    onClick={() => switchMode('reset')}
                    className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Back to Sign In
                </button>
              )}
            </div>
          </>

        {!isInstalled && !isInIframe && canDirectInstall && (
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-center">
            <button
              type="button"
              onClick={() => void promptInstall()}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              App
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
