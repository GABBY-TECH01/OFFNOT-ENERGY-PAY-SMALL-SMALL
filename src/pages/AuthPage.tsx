import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Shield,
  UserCheck,
  UserPlus,
  Wrench,
} from 'lucide-react';
import {
  GOOGLE_REDIRECT_PENDING_KEY,
  INTENDED_ROUTE_STORAGE_KEY,
  useAuth,
} from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { getAuthRedirectUrl, isSupabaseHydrationPending } from '../lib/supabase';
import type { AccountPricingType, PageRoute } from '../types';
import { INSTALLER_WHATSAPP_GROUP_URL } from '../utils/instalments';
import { DEFAULT_LOGO_URL } from '../utils/seedData';
import {
  sanitizeAssetImageUrl,
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
} from '../utils/sanitize';
import { PWAInstallButton } from '../components/PWAInstallButton';

interface AuthPageProps {
  onNavigate: (route: PageRoute) => void;
}

export function AuthPage({ onNavigate }: AuthPageProps) {
  const { logoUrl } = useStore();
  const effectiveLogoUrl = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);
  const {
    user,
    isStaff,
    isInstaller,
    needsCustomerOnboarding,
    accountTypeChoice,
    setInstallerChoice,
    isBootstrapEmailUnverified,
    authReady,
    staffLoading,
    supabaseConfigured,
    passwordRecoveryMode,
    clearPasswordRecoveryMode,
    completePasswordRecovery,
    signInWithGoogle,
    signInWithEmail,
    activateSuperAdminWithPassword,
    signInWithLegacyFirebaseBridge,
    registerWithEmail,
    resetPassword,
    resendVerificationEmail,
    logout,
  } = useAuth();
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
  const [password, setPassword] = useState('');
  const [newRecoveryPassword, setNewRecoveryPassword] = useState('');
  const [confirmRecoveryPassword, setConfirmRecoveryPassword] = useState('');
  const [joinedInstallerGroup, setJoinedInstallerGroup] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [awaitingEmailConfirmationFor, setAwaitingEmailConfirmationFor] = useState<string | null>(
    null
  );
  const [pendingRedirect, setPendingRedirect] = useState(() => {
    try {
      return sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [showPopupBlockedHelp, setShowPopupBlockedHelp] = useState(false);
  const [superAdminStatus, setSuperAdminStatus] = useState<{
    serverConfigured: boolean;
    superAdminExists: boolean;
    superAdminConfirmed: boolean;
    hasPasswordIdentity: boolean;
    bootstrapAvailable: boolean;
    schemaReady: boolean;
  } | null>(null);
  const [showSuperAdminPanel, setShowSuperAdminPanel] = useState(false);
  const [adminNewPassword, setAdminNewPassword] = useState('');
  const [legacyFirebasePassword, setLegacyFirebasePassword] = useState('');
  const [showLegacyPasswordBridge, setShowLegacyPasswordBridge] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/auth/super-admin-status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setSuperAdminStatus(data);
        if (data.bootstrapAvailable) {
          setShowSuperAdminPanel(true);
        }
      })
      .catch(() => {
        // ignore background check failure
      });
    return () => {
      active = false;
    };
  }, []);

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

  // Seamless Role-Based Redirection right after sign-in without holding customers on a wait screen
  useEffect(() => {
    if (!authReady || !user) return;
    if (passwordRecoveryMode || isBootstrapEmailUnverified || needsCustomerOnboarding) return;
    if (staffLoading && !isStaff) return;

    if (pendingRedirect) {
      setPendingRedirect(false);
      try {
        sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
      } catch {
        // ignore
      }
      const intended = readAndClearIntendedRoute();
      onNavigate(isStaff ? 'admin' : intended || 'home');
    }
  }, [
    authReady,
    staffLoading,
    user,
    isStaff,
    passwordRecoveryMode,
    isBootstrapEmailUnverified,
    needsCustomerOnboarding,
    pendingRedirect,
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
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4 shadow-sm">
          <Lock className="w-10 h-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white text-center">
            Set Your New OFFNOT Password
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
                setInfo('Password updated! You can now access your OFFNOT ENERGY account.');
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
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                New Password
              </label>
              <input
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
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Confirm New Password
              </label>
              <input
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
              className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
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

  if (user && isBootstrapEmailUnverified) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14">
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-4 shadow-sm">
          <Shield className="w-10 h-10 text-amber-600 dark:text-amber-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white text-center">
            Verify Your Email ({user.email})
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            For security, administrator sign-ups require email confirmation before dashboard access
            unlocks. Click the confirmation link sent to <strong>{user.email}</strong> and then
            reload this page.
          </p>
          {error && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 p-3 text-xs text-red-800 dark:text-red-300">
              {error}
            </div>
          )}
          {info && (
            <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-800 dark:text-emerald-300">
              {info}
            </div>
          )}
          <div className="flex flex-col gap-2.5 pt-2">
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                setError('');
                setInfo('');
                setLoading(true);
                try {
                  await resendVerificationEmail(user.email || undefined);
                  setInfo('Verification email sent! Check your Inbox and Spam folder, then reload.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to send verification email.');
                } finally {
                  setLoading(false);
                }
              }}
              className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Sending...' : 'Resend Verification Email'}
            </button>
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full py-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <CheckCircle2 className="w-10 h-10 text-emerald-700 dark:text-emerald-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            Signed in as {user.displayName || user.email}
          </h1>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold">
            {isStaff ? (
              <>
                <Shield className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                Authorized Staff / Admin
              </>
            ) : isInstaller ? (
              <>
                <Wrench className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400" />
                Account Type: Installer/Dealer
              </>
            ) : (
              <>
                <UserCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                Account Type: Enduser
              </>
            )}
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {isStaff
              ? 'Access the OFFNOT ENERGY Admin Dashboard to manage products, orders, instalments, and deliveries.'
              : 'Your OFFNOT ENERGY customer account is active. Continue shopping or view your orders and payment schedule.'}
          </p>
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                const intended = readAndClearIntendedRoute();
                onNavigate(isStaff ? 'admin' : intended || 'home');
              }}
              className="w-full py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
            >
              {isStaff ? 'Continue to Admin Dashboard' : 'Continue to OFFNOT ENERGY'}
            </button>
            {!isStaff && (
              <button
                type="button"
                onClick={() => onNavigate('account')}
                className="w-full py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                View My Orders &amp; Dashboard
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full py-2 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            Sign Out &amp; Switch Account
          </button>
          <div className="pt-2 text-left">
            <PWAInstallButton />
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
      return 'Google sign-in window was closed before completing sign-in. Click the Google button again to continue.';
    }
    if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
      return 'Google OAuth provider is not enabled in Supabase Authentication yet. Please use Email & Password below, or enable Google in Supabase → Authentication → Providers.';
    }
    if (lower.includes('email not confirmed')) {
      setAwaitingEmailConfirmationFor(sanitizeEmail(email) || null);
      return 'Your email address has not been confirmed yet. Check your Inbox/Spam for the Supabase confirmation link or click "Resend Confirmation Email" below.';
    }
    if (lower.includes('invalid login credentials')) {
      if (sanitizeEmail(email) === 'francisgabriel932@gmail.com') {
        setShowSuperAdminPanel(true);
        return 'Your Supabase Super Admin login has not been activated or uses a different password than your old Firebase account. Use the "Super Admin Activation & Recovery" panel below to sign in right away.';
      }
      return 'Incorrect email or password. Please verify your credentials or click "Forgot password?" below.';
    }
    if (lower.includes('already registered') || lower.includes('already exists')) {
      return 'An account with this email already exists. Switch to "Sign In" or reset your password if needed.';
    }
    if (lower.includes('rate limit') || lower.includes('too many requests')) {
      return 'Too many sign-in attempts right now. Please wait a minute and try again.';
    }
    if (lower.includes('failed to fetch') || lower.includes('network')) {
      return 'Unable to reach the authentication service right now. Check your internet connection and try again.';
    }
    return msg;
  };

  const handleGoogle = async () => {
    setError('');
    setInfo('');
    setShowPopupBlockedHelp(false);
    setLoading(true);
    try {
      setPendingRedirect(true);
      await signInWithGoogle(selectedAccountTypeParam);
    } catch (err) {
      setPendingRedirect(false);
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
        setPendingRedirect(true);
        await signInWithEmail(cleanEmail, password, selectedAccountTypeParam);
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
            'Please enter a valid WhatsApp number (at least 10 digits) so the OFFNOT ENERGY team can follow up on your order.'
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
        setPendingRedirect(true);
        const res = await registerWithEmail(
          cleanName,
          cleanEmail,
          password,
          cleanPhone,
          selectedInstaller ? 'installer' : 'end_user',
          selectedInstaller ? joinedInstallerGroup : false
        );
        if (res && res.requiresEmailConfirmation) {
          setPendingRedirect(false);
          setAwaitingEmailConfirmationFor(cleanEmail);
          setInfo(
            `Account created for ${cleanEmail}! Check your Inbox (and Spam folder) for the confirmation link before signing in.`
          );
          setMode('login');
        }
      } else {
        if (!cleanEmail) {
          setError('Please enter your registered email address.');
          setLoading(false);
          return;
        }
        await resetPassword(cleanEmail);
        setInfo(
          `Password reset link sent to ${cleanEmail}. Check your Inbox and Spam folder, click the link to set your new password, then sign in.`
        );
      }
    } catch (err) {
      setPendingRedirect(false);
      setError(formatAuthError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
        <div className="text-center mb-5">
          <img
            src={effectiveLogoUrl}
            alt="OFFNOT ENERGY"
            decoding="async"
            fetchPriority="high"
            className="h-14 w-auto object-contain mx-auto mb-3 rounded-lg bg-white p-1"
          />
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white">
            {mode === 'login'
              ? 'Sign In to OFFNOT'
              : mode === 'register'
                ? 'Sign Up for OFFNOT'
                : 'Reset Your Password'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'reset'
              ? 'Enter your email address to receive a secure password reset link'
              : 'Sign in or create an account to shop solar packages & manage instalments'}
          </p>
        </div>

        {authReady && !supabaseConfigured && !isSupabaseHydrationPending() && (
          <div className="mb-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-900 dark:text-amber-200">
            Authentication environment variables are missing. Check{' '}
            <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>.
          </div>
        )}

        {/* Sign In / Sign Up Mode Tabs */}
        {mode !== 'reset' && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80 mb-5">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                mode === 'register'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Sign Up (New Account)
            </button>
          </div>
        )}

        {/* Installer vs Enduser Question */}
        {mode !== 'reset' && (
          <div className="mb-5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/35 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900 dark:text-slate-100">Are you an installer?</p>
              <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-400">Account Type</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  handleSelectInstallerOption(false);
                  setJoinedInstallerGroup(false);
                }}
                className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                  !selectedInstaller
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                No, Enduser
              </button>
              <button
                type="button"
                onClick={() => handleSelectInstallerOption(true)}
                className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                  selectedInstaller
                    ? 'border-orange-600 bg-orange-600 text-white'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                Yes, Installer/Dealer
              </button>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
              {selectedInstaller
                ? 'Installer/Dealer account selected. Registered installers join the official OFFNOT ENERGY Installer Network.'
                : 'Enduser customer account selected for home and business solar orders.'}
            </p>
          </div>
        )}

        {/* Google Auth */}
        <button
          type="button"
          disabled={loading}
          onClick={handleGoogle}
          className="w-full py-3 px-4 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-2.5 transition-colors cursor-pointer mb-2"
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
          {mode === 'register' ? 'Sign up with Google' : 'Sign in with Google'}
        </button>
        {mode === 'register' && (
          <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 mb-4">
            Fast Google sign-up verifies your email instantly; you’ll add your WhatsApp number right after.
          </p>
        )}

        <div className="relative flex py-2 items-center mb-5">
          <div className="grow border-t border-slate-200 dark:border-slate-800" />
          <span className="shrink mx-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500 uppercase">
            Or Email &amp; Password
          </span>
          <div className="grow border-t border-slate-200 dark:border-slate-800" />
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-3 space-y-2.5 text-xs text-red-800 dark:text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {showPopupBlockedHelp && typeof window !== 'undefined' && (
              <div className="pl-6 flex flex-wrap gap-2">
                <a
                  href={getAuthRedirectUrl('/?route=auth')}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
                >
                  Open Login in Full Browser Tab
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
              Resend Confirmation Email
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Full Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  WhatsApp Number *
                </label>
                <input
                  required
                  type="tel"
                  minLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 08031234567"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Required so our OFFNOT ENERGY team can follow up on your orders and solar inquiries.
                </p>
              </div>
              {selectedInstaller && (
                <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-3.5 space-y-2.5 text-xs">
                  <p className="font-bold text-orange-950 dark:text-orange-200 flex items-center gap-1.5">
                    <MessageCircle className="w-4 h-4 text-orange-700 dark:text-orange-400 shrink-0" />
                    Join OFFNOT ENERGY Installer Network (Required)
                  </p>
                  <p className="text-orange-900 dark:text-orange-200/90 leading-relaxed">
                    Every Installer/Dealer registering must join the official OFFNOT ENERGY
                    Installer Network WhatsApp group:
                  </p>
                  <a
                    href={INSTALLER_WHATSAPP_GROUP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800"
                  >
                    Join OFFNOT ENERGY Installer Network
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <label className="flex items-start gap-2 pt-1 text-orange-950 dark:text-orange-200 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={joinedInstallerGroup}
                      onChange={(e) => setJoinedInstallerGroup(e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-emerald-700"
                    />
                    <span>I have joined the OFFNOT ENERGY Installer Network WhatsApp group</span>
                  </label>
                </div>
              )}
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Email Address</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  required
                  type={showPassword ? 'text' : 'password'}
                  minLength={mode === 'register' ? 8 : 6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 chars (letters + numbers)' : '••••••••'}
                  className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
          >
            {mode === 'register' && <UserPlus className="w-4 h-4" />}
            {loading
              ? mode === 'reset'
                ? 'Sending Reset Email...'
                : mode === 'register'
                  ? 'Creating Account...'
                  : 'Signing in...'
              : mode === 'login'
                ? 'Sign In'
                : mode === 'register'
                  ? 'Create Account'
                  : 'Send Password Reset Email'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          {mode === 'login' ? (
            <>
              <button
                type="button"
                onClick={() => switchMode('register')}
                className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                New customer? Register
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

        {mode === 'login' && (
          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <button
              type="button"
              onClick={() => setShowSuperAdminPanel((prev) => !prev)}
              className="w-full flex items-center justify-between gap-2 text-xs font-bold text-slate-700 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                Super Admin Migration Login &amp; Recovery
              </span>
              <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                {showSuperAdminPanel ? 'Hide' : 'Open'}
              </span>
            </button>

            {showSuperAdminPanel && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 space-y-3 text-xs">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  Store Owner Access (francisgabriel932@gmail.com)
                </p>
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {superAdminStatus?.bootstrapAvailable
                    ? 'Your store moved from Firebase Auth to Supabase Auth. Activate your Super Admin password once below to create your Supabase login immediately, or sign in with your legacy Firebase Google account.'
                    : 'Sign in or set a new Supabase Super Admin password cleanly using your verified legacy Firebase owner account.'}
                </p>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {superAdminStatus?.bootstrapAvailable
                      ? 'Set Super Admin Password (at least 8 chars, letters + numbers)'
                      : 'Optional New Supabase Password (leave blank for 1-click sign in)'}
                  </label>
                  <input
                    type="password"
                    value={adminNewPassword}
                    onChange={(e) => setAdminNewPassword(e.target.value)}
                    placeholder="e.g. OffnotSolar2026"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>

                {superAdminStatus?.bootstrapAvailable && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={async () => {
                      setError('');
                      setInfo('');
                      setLoading(true);
                      try {
                        setPendingRedirect(true);
                        await activateSuperAdminWithPassword(adminNewPassword);
                      } catch (err) {
                        setPendingRedirect(false);
                        setError(formatAuthError(err));
                      } finally {
                        setLoading(false);
                      }
                    }}
                    className="w-full py-2.5 px-3 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                  >
                    {loading ? 'Activating Super Admin...' : 'Activate & Sign In as Super Admin'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setError('');
                    setInfo('');
                    setShowPopupBlockedHelp(false);
                    setLoading(true);
                    try {
                      setPendingRedirect(true);
                      await signInWithLegacyFirebaseBridge({
                        newPassword: adminNewPassword.trim() || undefined,
                      });
                    } catch (err) {
                      setPendingRedirect(false);
                      setError(formatAuthError(err));
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="w-full py-2.5 px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100 font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  Verify &amp; Sign In via Legacy Firebase Google
                </button>

                <button
                  type="button"
                  onClick={() => setShowLegacyPasswordBridge((prev) => !prev)}
                  className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  {showLegacyPasswordBridge
                    ? 'Hide legacy Firebase password form'
                    : 'Used an email password on legacy Firebase? Verify with it instead'}
                </button>

                {showLegacyPasswordBridge && (
                  <div className="space-y-2 pt-1 border-t border-emerald-200 dark:border-emerald-900">
                    <input
                      type="password"
                      value={legacyFirebasePassword}
                      onChange={(e) => setLegacyFirebasePassword(e.target.value)}
                      placeholder="Your previous Firebase password"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      disabled={loading || !legacyFirebasePassword}
                      onClick={async () => {
                        setError('');
                        setInfo('');
                        setLoading(true);
                        try {
                          setPendingRedirect(true);
                          await signInWithLegacyFirebaseBridge({
                            legacyFirebasePassword,
                            newPassword: adminNewPassword.trim() || undefined,
                          });
                        } catch (err) {
                          setPendingRedirect(false);
                          setError(formatAuthError(err));
                        } finally {
                          setLoading(false);
                        }
                      }}
                      className="w-full py-2 px-3 rounded-lg bg-slate-900 dark:bg-slate-800 text-white font-bold hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      Verify Legacy Password &amp; Sign In
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
}
