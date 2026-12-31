import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

export const OFFICIAL_SUPPORT_PHONE = '07047053453';
export const DUGBE_BRANCH_ADDRESS = 'Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan';
export const DALUTE_BRANCH_ADDRESS = 'Tipper Garage, Dalute Road, Ibadan';

interface AntiScamNoticeBannerProps {
  compact?: boolean;
  className?: string;
}

export function AntiScamNoticeBanner({
  compact = false,
  className = '',
}: AntiScamNoticeBannerProps) {
  return (
    <div
      role="note"
      aria-label="Official payment security notice"
      className={`rounded-xl border border-amber-300 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 ${
        compact ? 'p-3 text-[11px] sm:text-xs' : 'p-4 text-xs sm:text-sm'
      } flex items-start gap-2.5 text-amber-950 dark:text-amber-100 leading-relaxed ${className}`}
    >
      <ShieldAlert
        aria-hidden="true"
        className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5"
      />
      <p>
        <strong className="font-bold">Official Payment Notice:</strong> Never pay to personal
        account numbers sent on WhatsApp or DM—even if the sender uses OFFNOT ENERGY&apos;s name or
        logo. All verified payments are processed <strong>ONLY</strong> through this website via
        Paystack (or our official branch checkout).
      </p>
    </div>
  );
}

interface PolicyProtectionAccordionProps {
  defaultOpen?: boolean;
  className?: string;
  supportPhone?: string;
}

export function PolicyProtectionAccordion({
  defaultOpen = false,
  className = '',
  supportPhone = OFFICIAL_SUPPORT_PHONE,
}: PolicyProtectionAccordionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div
      className={`rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 overflow-hidden ${className}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors cursor-pointer"
      >
        <span>Delivery, Cancellation &amp; Protection Policy</span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Delivery &amp; Inspection
            </p>
            <p className="mt-0.5">
              Estimated after full payment verification: 1–2 working days (Ibadan Metropolis), 2–4
              working days (Oyo / Ogun / Lagos / Osun Express), and 4–7 working days (Nationwide
              Logistics). Inspect your inverter, battery &amp; panels before signing off on
              delivery.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">Price Protection</p>
            <p className="mt-0.5">
              Your agreed total is locked at checkout and unaffected by future market price updates.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Out-of-Stock / Discontinued Guarantee
            </p>
            <p className="mt-0.5">
              If a specific model is discontinued at completion, choose between an
              equivalent/upgraded unit or a full refund.
            </p>
          </div>
          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Warranty &amp; Support
            </p>
            <p className="mt-0.5">
              Manufacturer warranty backed by physical Ibadan branch after-sales support (Dugbe &amp;
              Dalute Branches ·{' '}
              <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-200">
                {supportPhone}
              </span>
              ).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

interface BranchAndPaymentSecurityStripProps {
  compact?: boolean;
  supportPhone?: string;
  className?: string;
}

export function BranchAndPaymentSecurityStrip({
  compact = false,
  supportPhone = OFFICIAL_SUPPORT_PHONE,
  className = '',
}: BranchAndPaymentSecurityStripProps) {
  if (compact) {
    return (
      <div
        className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs text-slate-700 dark:text-slate-300 ${className}`}
      >
        <div className="flex items-start gap-2.5">
          <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong className="text-slate-900 dark:text-white">No Card or BVN Stored.</strong>{' '}
            OFFNOT ENERGY does not store your debit card or BVN details. Payments are encrypted and
            processed via Paystack.
          </p>
        </div>
        <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 space-y-1.5 text-[11px] leading-relaxed">
          <p className="flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-slate-900 dark:text-slate-100">Dugbe Branch:</strong>{' '}
              {DUGBE_BRANCH_ADDRESS}
            </span>
          </p>
          <p className="flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-slate-900 dark:text-slate-100">Dalute Branch:</strong>{' '}
              {DALUTE_BRANCH_ADDRESS}
            </span>
          </p>
          <p className="flex items-center gap-2 pt-0.5">
            <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
            <span>
              Official Support Line:{' '}
              <a
                href={`tel:${supportPhone}`}
                className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                {supportPhone}
              </a>
            </span>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-start ${className}`}
    >
      <div className="md:col-span-5 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No Card or BVN Details Stored
          </h3>
          <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
            OFFNOT ENERGY does not store your debit card or BVN details. Payments are encrypted and
            processed via Paystack, with a sealed{' '}
            <span className="font-mono-num font-semibold text-slate-800 dark:text-slate-100">
              RCP-*
            </span>{' '}
            official receipt issued for every single payment.
          </p>
        </div>
      </div>

      <div className="md:col-span-7 md:pl-6 md:border-l border-slate-200 dark:border-slate-800 space-y-2.5">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Verified Physical Branches in Ibadan
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-slate-100">Dugbe Branch</p>
              <p className="leading-snug">{DUGBE_BRANCH_ADDRESS}</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-slate-900 dark:text-slate-100">Dalute Branch</p>
              <p className="leading-snug">{DALUTE_BRANCH_ADDRESS}</p>
            </div>
          </div>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 pt-0.5">
          <Phone className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
          Official Support Line:{' '}
          <a
            href={`tel:${supportPhone}`}
            className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400 hover:underline"
          >
            {supportPhone}
          </a>
        </p>
      </div>
    </div>
  );
}
