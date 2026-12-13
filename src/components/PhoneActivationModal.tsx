import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Phone,
} from 'lucide-react';
import { sanitizeEmail, sanitizePhone } from '../utils/sanitize';

interface PhoneActivationModalProps {
  initialPhone?: string;
  onActivated: (info: { phone: string; email?: string | null }) => void;
  onBackToLogin: () => void;
}

export function PhoneActivationModal({
  initialPhone = '',
  onActivated,
  onBackToLogin,
}: PhoneActivationModalProps) {
  const [step, setStep] = useState<'request' | 'verify' | 'done'>('request');
  const [phone, setPhone] = useState(initialPhone);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [activatedContact, setActivatedContact] = useState<{
    phone: string;
    email?: string | null;
  } | null>(null);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg('');
    setInfoMsg('');

    const cleanPhone = sanitizePhone(phone).slice(0, 32);
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setErrorMsg('Please enter the WhatsApp / phone number registered for you (at least 10 digits).');
      return;
    }

    const cleanEmail = email.trim() ? sanitizeEmail(email).slice(0, 160) : '';
    if (email.trim() && (!cleanEmail || !cleanEmail.includes('@'))) {
      setErrorMsg('Please enter a valid email address or leave email blank.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/customer-activation/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          email: cleanEmail || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.message || json.error || 'Unable to dispatch activation code.');
      }
      setInfoMsg(
        json.message || 'If your phone number is registered, a 6-digit activation code has been sent.'
      );
      setStep('verify');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send activation code.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyAndActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setErrorMsg('');
    setInfoMsg('');

    const cleanPhone = sanitizePhone(phone).slice(0, 32);
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setErrorMsg('Enter your registered phone number.');
      return;
    }
    const cleanOtp = otp.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setErrorMsg('Enter the 6-digit verification code sent to your phone or email.');
      return;
    }
    if (
      newPassword.length < 8 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setErrorMsg('Password must be at least 8 characters and include both letters and numbers.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg('Passwords do not match.');
      return;
    }

    const cleanEmail = email.trim() ? sanitizeEmail(email).slice(0, 160) : '';
    setLoading(true);
    try {
      const res = await fetch('/api/auth/customer-activation/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: cleanPhone,
          otp: cleanOtp,
          newPassword,
          email: cleanEmail || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        activated?: boolean;
        email?: string | null;
        phone?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.activated) {
        throw new Error(json.message || json.error || 'Unable to verify activation code.');
      }
      const contact = {
        phone: json.phone || cleanPhone,
        email: json.email || cleanEmail || null,
      };
      setActivatedContact(contact);
      setStep('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'done' && activatedContact) {
    return (
      <div className="space-y-4 text-center py-2">
        <CheckCircle2 className="w-10 h-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
          Account Activated
        </h2>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Your password is now set! You can sign in using your{' '}
          {activatedContact.email ? (
            <>
              email (<strong>{activatedContact.email}</strong>) or{' '}
            </>
          ) : null}
          phone number (<strong>{activatedContact.phone}</strong>) and your new password.
        </p>
        <button
          type="button"
          onClick={() => onActivated(activatedContact)}
          className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
        >
          Proceed to Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {errorMsg && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 p-3 flex items-start gap-2 text-xs text-red-800 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {infoMsg && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 p-3 flex items-start gap-2 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{infoMsg}</span>
        </div>
      )}

      {step === 'request' ? (
        <form onSubmit={handleRequestCode} className="space-y-3.5">
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Registered by an OFFNOT ENERGY branch or field representative? Enter your phone number to receive a 6-digit verification code and set your own password.
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Registered Phone / WhatsApp Number *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                required
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 08031234567"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Email Address (Optional — for code delivery &amp; receipts)
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com (optional)"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Sending Activation Code...' : 'Send 6-Digit Activation Code'}
          </button>
          <div className="flex items-center justify-between text-xs pt-1">
            <button
              type="button"
              onClick={() => setStep('verify')}
              className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Already have a 6-digit code?
            </button>
            <button
              type="button"
              onClick={onBackToLogin}
              className="text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleVerifyAndActivate} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Registered Phone / WhatsApp Number *
            </label>
            <input
              required
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 08031234567"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              6-Digit Activation Code *
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                required
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm tracking-widest font-mono-num text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Email Address (Optional)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Optional email for order receipts"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Create Your Password *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                required
                type="password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 chars (letters + numbers)"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Confirm Password *
            </label>
            <input
              required
              type="password"
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            {loading ? 'Activating Account...' : 'Verify Code & Set Password'}
          </button>
          <div className="flex items-center justify-between text-xs pt-1">
            <button
              type="button"
              onClick={() => setStep('request')}
              className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Resend / Request New Code
            </button>
            <button
              type="button"
              onClick={onBackToLogin}
              className="text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
            >
              Back to Sign In
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
