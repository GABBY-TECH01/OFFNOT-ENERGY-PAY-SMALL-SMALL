import React, { useEffect, useState } from 'react';
import { useStore } from '../context/StoreContext';
import {
  resolveApprovedServiceChargePercent,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';

interface PoliciesPageProps {
  initialTab?: string;
}

const TABS = [
  { id: 'instalment', label: 'Instalment Terms' },
  { id: 'delivery', label: 'Delivery & Installation' },
  { id: 'warranty', label: 'Warranty Policy' },
  { id: 'returns', label: 'Return & Refund Policy' },
  { id: 'privacy', label: 'Privacy Policy (NDPA)' },
  { id: 'terms', label: 'Terms & Conditions' },
  { id: 'cookies', label: 'Cookie Policy' },
  { id: 'accessibility', label: 'Accessibility' },
  { id: 'faq', label: 'FAQ' },
];

function buildPoliciesFaqs(payOncePct: number) {
  return [
    {
      q: 'What is the maximum instalment repayment duration at OFFNOT ENERGY?',
      a: `Approved active plans run 1 to 12 months (up to 1 year) on monthly plans or 1 to 52 weeks on weekly plans. Pay Once carries the active Pay Once rate (${payOncePct}% service charge), while each instalment duration carries its own approved percentage calculated once on the original product price (never compounded).`,
    },
    {
      q: 'Do I get delivery immediately after paying my first instalment?',
      a: `No. ${STRICT_RELEASE_POLICY_COPY}`,
    },
    {
      q: 'How quickly does my instalment plan start?',
      a: 'Your weekly or monthly instalment plan starts immediately when you pay your 1st instalment at checkout via Paystack Titan or verified bank transfer — no waiting for manual review. Delivery and installation strictly remain locked until 100% payment completion.',
    },
    {
      q: 'What payment methods are accepted?',
      a: 'We process online payments securely through Paystack Titan (debit cards, Pay with Bank, bank transfers, USSD). When enabled by OFFNOT ENERGY management, verified Direct Bank Transfers and Ibadan branch payments are also supported.',
    },
    {
      q: 'Can I buy individual inverters, batteries, or panels on weekly or monthly instalment?',
      a: `Yes! Individual products and cart orders from ₦100,000+ (when marked eligible) can be paid once (${payOncePct}% service charge) OR via approved weekly (1–52 weeks) and monthly (1–12 months) instalment plans.`,
    },
  ];
}

export function PoliciesPage({ initialTab = 'instalment' }: PoliciesPageProps) {
  const { storeSettings } = useStore();
  const [activeTab, setActiveTab] = useState(
    TABS.some((t) => t.id === initialTab) ? initialTab : 'instalment'
  );
  const supportEmail = storeSettings.supportEmail || 'offnotenergy@gmail.com';
  const supportPhone = storeSettings.supportPhone || '07047053453';
  const payOncePct = resolveApprovedServiceChargePercent(
    storeSettings.instalmentPricingConfig,
    'full',
    1
  ).percent;
  const FAQS = buildPoliciesFaqs(payOncePct);

  useEffect(() => {
    if (TABS.some((t) => t.id === initialTab)) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 sm:py-12">
      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-6">
        OFFNOT ENERGY Policies, Compliance &amp; FAQ
      </h1>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-4 mb-8">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeTab === tab.id
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-5">
        {activeTab === 'instalment' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Instalment Payment Terms &amp; Release Policy
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {storeSettings.instalmentTerms}
            </p>
          </div>
        )}

        {activeTab === 'delivery' && (
          <div className="space-y-4 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Delivery, Branch Pickup &amp; Installation Policy
            </h2>
            <p>
              OFFNOT ENERGY fulfills verified orders through branch collection, coordinated logistics
              delivery, and professional solar engineering installation across Ibadan, Oyo State, and
              nationwide Nigeria.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Strict Full-Payment Release Rule:</strong> {STRICT_RELEASE_POLICY_COPY}
              </li>
              <li>
                <strong>Ibadan Branches:</strong> Head Office — Opposite Sweetco, Dugbe, Iyaganku
                Road, Ibadan ({' '}
                <span className="font-mono-num font-semibold">07064159047</span>); Branch Office —
                Inside Tipper Garage, Dalute Road, Ibadan ({' '}
                <span className="font-mono-num font-semibold">08087928125</span>).
              </li>
              <li>
                <strong>Scheduling &amp; Inspection:</strong> Once an order reaches 100% verified
                settlement, our fulfilment team schedules dispatch or engineering installation and
                shares tracking details inside your Customer Dashboard. Customers should inspect
                hardware serial numbers and packaging upon handover.
              </li>
              <li>
                <strong>Fulfilment Support:</strong> Contact Customer Service on{' '}
                <span className="font-mono-num font-semibold">{supportPhone}</span> or{' '}
                <a href={`mailto:${supportEmail}`} className="font-semibold text-emerald-700 dark:text-emerald-400 underline">
                  {supportEmail}
                </a>{' '}
                for delivery updates or installation rescheduling.
              </li>
            </ul>
          </div>
        )}

        {activeTab === 'faq' && (
          <div className="space-y-5">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Frequently Asked Questions</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {FAQS.map((item) => (
                <div key={item.q} className="py-4 first:pt-0 last:pb-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-1.5">{item.q}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.a}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'warranty' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Warranty Policy</h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {storeSettings.warrantyPolicy}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
              Manufacturer warranty periods and statutory defect protections under the Federal
              Competition and Consumer Protection Act (FCCPA) 2018 apply according to the product
              documentation issued on your invoice and sealed receipt.
            </p>
          </div>
        )}

        {activeTab === 'returns' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Return, Cancellation &amp; Refund Policy</h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {storeSettings.returnPolicy}
            </p>
            <div className="text-xs text-slate-600 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1.5">
              <p>
                <strong>FCCPC Consumer Protection Notice:</strong> Eligible refund requests for
                verified overpayments, cancelled pre-dispatch orders, or defective products confirmed
                on inspection are reviewed transparently by OFFNOT ENERGY Accounts &amp; Management
                and tracked inside your Customer Dashboard.
              </p>
              <p>
                Disputes or refund inquiries may be sent to{' '}
                <a href={`mailto:${supportEmail}`} className="font-semibold text-emerald-700 dark:text-emerald-400 underline">
                  {supportEmail}
                </a>{' '}
                or <span className="font-mono-num font-semibold">{supportPhone}</span>.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'privacy' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Privacy Policy (Nigeria Data Protection Act 2023)
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {storeSettings.privacyPolicy}
            </p>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p className="font-bold text-slate-900 dark:text-white">
                NDPA 2023 &amp; NDPC Data Subject Rights Summary
              </p>
              <p>
                OFFNOT ENERGY acts as Data Controller for personal details collected during waitlist
                registration, account sign-up, order checkout, Paystack Titan payment verification,
                and customer service inquiries. Data is processed solely for fulfilling orders,
                managing repayment schedules, issuing tax/payment receipts, preventing fraud, and
                delivering requested updates.
              </p>
              <p>
                <strong>Age Eligibility (18+):</strong> OFFNOT ENERGY accounts, waitlist
                registration, and purchases are intended strictly for individuals who are at least
                18 years old. We do not knowingly collect personal information from anyone under
                the age of 13 or enter into instalment agreements with minors.
              </p>
              <p>
                Under the Nigeria Data Protection Act (NDPA) 2023 and NDPC General Application and
                Implementation Directive (GAID), you have the right to request access, correction,
                portability, restriction, withdrawal of marketing consent, or deletion of your
                personal records (subject to statutory accounting retention) by contacting{' '}
                <a href={`mailto:${supportEmail}`} className="font-semibold text-emerald-700 dark:text-emerald-400 underline">
                  {supportEmail}
                </a>{' '}
                or calling <span className="font-mono-num font-semibold">{supportPhone}</span>.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'terms' && (
          <div className="space-y-4">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Terms and Conditions</h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
              {storeSettings.termsAndConditions}
            </p>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
              <p className="font-bold text-slate-900 dark:text-white">
                Electronic Transactions &amp; Pricing Transparency
              </p>
              <p>
                <strong>Age Eligibility:</strong> By creating an account, joining our waitlist, or
                placing an order on OFFNOT ENERGY, you confirm that you are at least 18 years old
                and legally capable of entering into a binding agreement.
              </p>
              <p>
                All prices on OFFNOT ENERGY are displayed in Nigerian Naira (₦). Electronic orders,
                verified digital receipts (<span className="font-mono-num">RCP-*</span>), and consent
                records constitute valid electronic contracts under Nigeria&apos;s National Digital
                Economy and E-Governance Act 2024 and applicable consumer laws under the Federal
                Competition and Consumer Protection Act (FCCPA) 2018.
              </p>
            </div>
          </div>
        )}

        {activeTab === 'cookies' && (
          <div className="space-y-4 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Cookie &amp; Local Storage Policy
            </h2>
            <p>
              OFFNOT ENERGY uses strictly necessary cookies and browser local/session storage to
              deliver reliable e-commerce security and checkout continuity, alongside optional
              categories you can manage at any time.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Essential Storage:</strong> Required for authentication sessions, cart
                preservation, Paystack verification references, and fraud/CSRF protection.
              </li>
              <li>
                <strong>Preferences Storage (Optional):</strong> Remembers your dark/light theme
                choice and catalog filters.
              </li>
              <li>
                <strong>Promotional Updates (Optional):</strong> Controls optional launch and flash
                sale notifications.
              </li>
            </ul>
            <div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent('offnot-open-cookie-settings'))}
                className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
              >
                Manage Cookie Preferences
              </button>
            </div>
          </div>
        )}

        {activeTab === 'accessibility' && (
          <div className="space-y-4 text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              Accessibility Statement (WCAG 2.2 AA)
            </h2>
            <p>
              OFFNOT ENERGY is committed to making our solar marketplace accessible across mobile
              devices, tablets, desktop browsers, and assistive technologies in alignment with Web
              Content Accessibility Guidelines (WCAG) 2.2 Level AA.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>Semantic headings, form labels, and keyboard focus visibility across menus and checkout.</li>
              <li>Responsive touch targets sized for mobile usability on slow or unstable networks.</li>
              <li>Respect for reduced-motion accessibility preferences during startup and transitions.</li>
            </ul>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              If you encounter any accessibility barrier or require assistance placing an order,
              reach Customer Service on <span className="font-mono-num font-semibold">{supportPhone}</span>{' '}
              or <a href={`mailto:${supportEmail}`} className="font-semibold text-emerald-700 dark:text-emerald-400 underline">{supportEmail}</a>.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
