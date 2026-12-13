import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { OFFICIAL_BRANCHES } from '../utils/branches';
import { isReservedRoleDisplayName } from '../shared/staffIdentity';
import { sanitizeEmail, sanitizePhone, sanitizeSingleLine } from '../utils/sanitize';
import type { AccountPricingType } from '../types';

interface StaffCustomerRegistrationPanelProps {
  defaultBranch?: string;
  onRegistered?: (result: {
    profileId: string;
    fullName: string;
    phone: string;
    branch: string;
  }) => void;
}

interface DuplicateCustomerInfo {
  displayName?: string;
  phoneMasked?: string;
  emailMasked?: string | null;
  createdAt?: string | null;
}

interface RegistrationSuccessPayload {
  customer: {
    profileId: string;
    fullName: string;
    phone: string;
    email?: string | null;
    customerType: AccountPricingType;
    branch: string;
    registeredByName: string;
  };
  activation: {
    smsSent: boolean;
    emailSent: boolean;
    activationPath: string;
    deliveryNote: string;
  };
}

export function StaffCustomerRegistrationPanel({
  defaultBranch,
  onRegistered,
}: StaffCustomerRegistrationPanelProps) {
  const { user } = useAuth();
  const { storeSettings } = useStore();

  const branchOptions = useMemo(() => {
    const base =
      storeSettings.branches && storeSettings.branches.length > 0
        ? storeSettings.branches.map((b) => b.name)
        : OFFICIAL_BRANCHES.map((b) => b.name);
    const set = new Set<string>(base);
    if (defaultBranch && defaultBranch.trim()) {
      set.add(defaultBranch.trim());
    }
    set.add('Head Office');
    return Array.from(set);
  }, [storeSettings.branches, defaultBranch]);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [customerType, setCustomerType] = useState<AccountPricingType>('end_user');
  const [email, setEmail] = useState('');
  const [branch, setBranch] = useState<string>(
    defaultBranch && defaultBranch.trim()
      ? defaultBranch.trim()
      : OFFICIAL_BRANCHES[0]?.name || 'Dugbe Branch'
  );
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [duplicateInfo, setDuplicateInfo] = useState<DuplicateCustomerInfo | null>(null);
  const [successData, setSuccessData] = useState<RegistrationSuccessPayload | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || submitting) return;
    setErrorMsg('');
    setDuplicateInfo(null);
    setSuccessData(null);

    const cleanName = sanitizeSingleLine(fullName, 120);
    if (cleanName.length < 2 || isReservedRoleDisplayName(cleanName)) {
      setErrorMsg('Please enter the customer’s real full name (staff role titles cannot be used).');
      return;
    }

    const cleanPhone = sanitizePhone(phone).slice(0, 32);
    if (cleanPhone.replace(/\D/g, '').length < 10) {
      setErrorMsg('Please enter a valid WhatsApp / phone number (at least 10 digits).');
      return;
    }

    const cleanEmail = email.trim() ? sanitizeEmail(email).slice(0, 160) : '';
    if (email.trim() && (!cleanEmail || !cleanEmail.includes('@'))) {
      setErrorMsg('Please enter a valid customer email address or leave email blank.');
      return;
    }

    setSubmitting(true);
    try {
      const token = await user.getIdToken();
      if (!token) {
        throw new Error('Your staff session expired. Please refresh or sign in again.');
      }

      const res = await fetch('/api/staff/customers/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fullName: cleanName,
          phone: cleanPhone,
          email: cleanEmail || undefined,
          customerType,
          branch,
          notes: notes.trim(),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        existingCustomer?: DuplicateCustomerInfo | null;
        customer?: RegistrationSuccessPayload['customer'];
        activation?: RegistrationSuccessPayload['activation'];
      };

      if (res.status === 409 && payload.error === 'DUPLICATE_CUSTOMER') {
        setDuplicateInfo(payload.existingCustomer || null);
        setErrorMsg(
          payload.message || 'This customer phone number or email is already registered on OFFNOT ENERGY.'
        );
        return;
      }

      if (!res.ok || !payload.ok || !payload.customer || !payload.activation) {
        throw new Error(payload.message || payload.error || 'Unable to register customer.');
      }

      setSuccessData({
        customer: payload.customer,
        activation: payload.activation,
      });

      onRegistered?.({
        profileId: payload.customer.profileId,
        fullName: payload.customer.fullName,
        phone: payload.customer.phone,
        branch: payload.customer.branch,
      });

      setFullName('');
      setPhone('');
      setEmail('');
      setNotes('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register customer right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const fullActivationUrl =
    successData?.activation.activationPath && typeof window !== 'undefined'
      ? `${window.location.origin}${successData.activation.activationPath}`
      : successData?.activation.activationPath || '';

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center shrink-0">
            <UserPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Register Customer (Phone-First · Email Optional)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Registrations are securely attributed to your active staff account &amp; branch on the server.
            </p>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div
          className={`rounded-xl border p-3.5 text-xs space-y-2 ${
            duplicateInfo
              ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300'
          }`}
        >
          <div className="flex items-start gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
          {duplicateInfo && (
            <div className="pl-6 text-[11px] space-y-0.5 text-amber-900 dark:text-amber-300">
              <p>
                Existing Customer: <strong>{duplicateInfo.displayName || 'Customer'}</strong>
              </p>
              <p>
                Phone: {duplicateInfo.phoneMasked || '—'}
                {duplicateInfo.emailMasked ? ` · Email: ${duplicateInfo.emailMasked}` : ''}
              </p>
              <p className="opacity-85">
                This duplicate check was logged automatically; ask the customer to use &ldquo;Activate Phone Account&rdquo; or &ldquo;Forgot password?&rdquo; on the Login page.
              </p>
            </div>
          )}
        </div>
      )}

      {successData && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 p-4 space-y-2.5 text-xs text-emerald-950 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Customer Registered: {successData.customer.fullName}
          </div>
          <p className="text-slate-700 dark:text-slate-300">
            Attributed to <strong>{successData.customer.registeredByName}</strong> ·{' '}
            <strong>{successData.customer.branch}</strong> · Type:{' '}
            <strong>{successData.customer.customerType === 'installer' ? 'Installer / Dealer' : 'End User'}</strong>
          </p>
          <p className="text-slate-700 dark:text-slate-300">{successData.activation.deliveryNote}</p>
          {fullActivationUrl && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(fullActivationUrl);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 3000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Activation Link Copied' : 'Copy Customer Self-Activation Link'}
              </button>
              <a
                href={`https://wa.me/${successData.customer.phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                  `Hello ${successData.customer.fullName}, your OFFNOT ENERGY customer profile is ready! Activate your account and set your password here: ${fullActivationUrl}`
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-600 text-emerald-800 dark:text-emerald-300 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Share Activation Link via WhatsApp
              </a>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Customer Full Name *
            </label>
            <input
              required
              type="text"
              maxLength={120}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Chinedu Okafor"
              className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              WhatsApp / Phone Number *
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                required
                type="tel"
                maxLength={32}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 08031234567"
                className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Customer Account Type *
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setCustomerType('end_user')}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  customerType === 'end_user'
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                End User
              </button>
              <button
                type="button"
                onClick={() => setCustomerType('installer')}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  customerType === 'installer'
                    ? 'bg-orange-600 text-white border-orange-600'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
                }`}
              >
                Installer / Dealer
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Registration Branch *
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              >
                {branchOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Email Address (Optional)
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="email"
              maxLength={160}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Leave blank if customer has no active email"
              className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
            Field / Desk Notes (Optional)
          </label>
          <textarea
            rows={2}
            maxLength={500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Interested in 5kVA Lithium package at Dugbe market..."
            className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer transition-colors"
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
          {submitting ? 'Registering Customer...' : 'Register Customer Account'}
        </button>
      </form>
    </div>
  );
}
