import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import {
  computeAuthoritativeInstalmentPricing,
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  resolveApprovedServiceChargePercent,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { PageRoute, PaymentFrequency } from '../types';
import { formatNgn } from '../utils/instalments';

interface HowItWorksPageProps {
  onNavigate: (route: PageRoute) => void;
}

export function HowItWorksPage({ onNavigate }: HowItWorksPageProps) {
  const { packages, storeSettings } = useStore();
  const pricingConfig = storeSettings.instalmentPricingConfig;
  const payOncePct = resolveApprovedServiceChargePercent(pricingConfig, 'full', 1).percent;
  const activeMonthlyDurations = useMemo(
    () => getActiveMonthlyDurations(pricingConfig),
    [pricingConfig]
  );
  const activeWeeklyDurations = useMemo(
    () => getActiveWeeklyDurations(pricingConfig),
    [pricingConfig]
  );

  const samplePkg = packages.find((p) => p.isPublished) || packages[0];
  const [selectedPkgId, setSelectedPkgId] = useState<string>(samplePkg?.id || '');
  const [frequency, setFrequency] = useState<PaymentFrequency>(() =>
    activeMonthlyDurations.length > 0
      ? 'monthly'
      : activeWeeklyDurations.length > 0
        ? 'weekly'
        : 'full'
  );
  const [durationCount, setDurationCount] = useState<number>(
    activeMonthlyDurations[activeMonthlyDurations.length - 1] ||
      activeWeeklyDurations[activeWeeklyDurations.length - 1] ||
      1
  );

  useEffect(() => {
    if (frequency === 'monthly') {
      if (activeMonthlyDurations.length === 0) {
        if (activeWeeklyDurations.length > 0) {
          setFrequency('weekly');
          setDurationCount(activeWeeklyDurations[activeWeeklyDurations.length - 1]);
        } else {
          setFrequency('full');
          setDurationCount(1);
        }
      } else if (!activeMonthlyDurations.includes(durationCount)) {
        setDurationCount(activeMonthlyDurations[activeMonthlyDurations.length - 1]);
      }
    } else if (frequency === 'weekly') {
      if (activeWeeklyDurations.length === 0) {
        if (activeMonthlyDurations.length > 0) {
          setFrequency('monthly');
          setDurationCount(activeMonthlyDurations[activeMonthlyDurations.length - 1]);
        } else {
          setFrequency('full');
          setDurationCount(1);
        }
      } else if (!activeWeeklyDurations.includes(durationCount)) {
        setDurationCount(activeWeeklyDurations[activeWeeklyDurations.length - 1]);
      }
    }
  }, [frequency, durationCount, activeMonthlyDurations, activeWeeklyDurations]);

  const activePkg = packages.find((p) => p.id === selectedPkgId) || samplePkg;
  const calc = useMemo(() => {
    if (!activePkg) return null;
    return computeAuthoritativeInstalmentPricing({
      originalPriceNgn: activePkg.priceNgn,
      paymentFrequency: frequency,
      durationCount: frequency === 'full' ? 1 : durationCount,
      pricingConfig,
      feesNgn: Math.round(activePkg.instalmentSurchargeNgn || 0),
    });
  }, [activePkg, frequency, durationCount, pricingConfig]);

  return (
    <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12 space-y-14">
      <div className="max-w-3xl">
        <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white mb-4">
          Save Toward Solar Like Ajo/Esusu—Not a Loan
        </h1>
        <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
          Pay Small-Small is disciplined, zero-stress saving toward owning genuine solar power—with{' '}
          <strong>no hidden fees</strong>, a <strong>100% Locked Price Guarantee</strong>, and a
          sealed <span className="font-mono-num font-semibold">RCP-*</span> official receipt for
          every single payment. Pay outright with <strong>{payOncePct}% service charge</strong>
          {activeWeeklyDurations.length > 0 || activeMonthlyDurations.length > 0
            ? `, or spread payments across approved ${
                activeWeeklyDurations.length > 0
                  ? `weekly (${activeWeeklyDurations[0]}–${activeWeeklyDurations[activeWeeklyDurations.length - 1]} weeks)`
                  : ''
              }${
                activeWeeklyDurations.length > 0 && activeMonthlyDurations.length > 0 ? ' or ' : ''
              }${
                activeMonthlyDurations.length > 0
                  ? `monthly (${activeMonthlyDurations[0]}–${activeMonthlyDurations[activeMonthlyDurations.length - 1]} months)`
                  : ''
              } plans`
            : ''}
          . Any approved service charge is calculated <strong>once</strong> on the original
          price—never compounded.
        </p>
      </div>

      {/* 4 Simple Steps */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[
          {
            num: '01',
            title: 'Choose your solar package or hardware',
            body: 'Select from our complete solar packages or individual inverters, batteries, and panels priced from ₦100,000+.',
          },
          {
            num: '02',
            title: '100% Locked Price Guarantee',
            body: `Once you start your plan (Pay Once at ${payOncePct}%, Weekly, or Monthly), your solar system price is locked—even if market prices rise tomorrow.`,
          },
          {
            num: '03',
            title: 'Save at your pace with RCP-* receipts',
            body: 'Pay via Paystack or verified branch transfer with zero hidden fees. Early payoff is allowed anytime—every payment issues a sealed RCP-* official receipt.',
          },
          {
            num: '04',
            title: 'Delivery & installation upon completion',
            body: 'Clear your remaining balance anytime for immediate delivery, branch pickup, or engineering installation once verified.',
          },
        ].map((step) => (
          <div
            key={step.num}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6"
          >
            <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num block mb-3">
              {step.num}
            </span>
            <h2 className="text-base font-bold text-slate-900 dark:text-white mb-2">{step.title}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{step.body}</p>
          </div>
        ))}
      </div>

      {/* Interactive Calculator Preview */}
      {activePkg && calc && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-6 space-y-5">
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
              Calculate Your Weekly or Monthly Plan
            </h2>

            <div>
              <label htmlFor="hiw-package" className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Choose Solar Package
              </label>
              <select
                id="hiw-package"
                value={activePkg.id}
                onChange={(e) => setSelectedPkgId(e.target.value)}
                className="w-full px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
              >
                {packages
                  .filter((p) => p.isPublished)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatNgn(p.priceNgn)})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">
                Payment Mode
              </label>
              <div
                className={`grid gap-2 ${
                  1 + (activeWeeklyDurations.length > 0 ? 1 : 0) + (activeMonthlyDurations.length > 0 ? 1 : 0) === 3
                    ? 'grid-cols-3'
                    : 1 + (activeWeeklyDurations.length > 0 ? 1 : 0) + (activeMonthlyDurations.length > 0 ? 1 : 0) === 2
                      ? 'grid-cols-2'
                      : 'grid-cols-1'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setFrequency('full')}
                  className={`py-2.5 px-2 rounded-lg border text-xs font-bold cursor-pointer ${
                    frequency === 'full'
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  Pay Once ({payOncePct}%)
                </button>
                {activeWeeklyDurations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFrequency('weekly');
                      if (!activeWeeklyDurations.includes(durationCount)) {
                        setDurationCount(activeWeeklyDurations[activeWeeklyDurations.length - 1]);
                      }
                    }}
                    className={`py-2.5 px-2 rounded-lg border text-xs font-bold cursor-pointer ${
                      frequency === 'weekly'
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Weekly ({activeWeeklyDurations[0]}–
                    {activeWeeklyDurations[activeWeeklyDurations.length - 1]}w)
                  </button>
                )}
                {activeMonthlyDurations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setFrequency('monthly');
                      if (!activeMonthlyDurations.includes(durationCount)) {
                        setDurationCount(activeMonthlyDurations[activeMonthlyDurations.length - 1]);
                      }
                    }}
                    className={`py-2.5 px-2 rounded-lg border text-xs font-bold cursor-pointer ${
                      frequency === 'monthly'
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Monthly ({activeMonthlyDurations[0]}–
                    {activeMonthlyDurations[activeMonthlyDurations.length - 1]}m)
                  </button>
                )}
              </div>
            </div>

            {frequency !== 'full' && (
              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  {frequency === 'weekly'
                    ? 'Select Approved Weekly Duration'
                    : 'Select Approved Monthly Duration'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(frequency === 'weekly' ? activeWeeklyDurations : activeMonthlyDurations).map(
                    (count) => {
                      const preview = computeAuthoritativeInstalmentPricing({
                        originalPriceNgn: activePkg.priceNgn,
                        paymentFrequency: frequency,
                        durationCount: count,
                        pricingConfig,
                        feesNgn: Math.round(activePkg.instalmentSurchargeNgn || 0),
                      });
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setDurationCount(count)}
                          className={`py-2 px-3 rounded-lg border text-xs font-bold cursor-pointer ${
                            durationCount === count
                              ? 'border-emerald-700 bg-emerald-700 text-white'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {count} {frequency === 'weekly' ? 'Wks' : count === 1 ? 'Mo' : 'Mos'} (
                          {preview.approvedServiceChargePercent}%)
                        </button>
                      );
                    }
                  )}
                </div>
              </div>
            )}

            <div className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Original Package Price</span>
                <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                  {formatNgn(calc.originalProductPriceNgn)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-400">Selected Plan</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {frequency === 'full'
                    ? `Pay Once (${calc.approvedServiceChargePercent}% Service Charge)`
                    : `${calc.durationCount} ${frequency === 'weekly' ? 'Weeks' : calc.durationCount === 1 ? 'Month' : 'Months'}`}
                </span>
              </div>
              <div className="flex justify-between text-orange-700 dark:text-orange-400">
                <span>
                  Approved Service Charge ({calc.approvedServiceChargePercent}%
                  {frequency !== 'full' ? ' applied once' : ''})
                </span>
                <span className="font-semibold font-mono-num">
                  +{formatNgn(calc.serviceChargeNgn + calc.feesNgn)}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-100 dark:border-slate-800 pt-2">
                <span className="font-bold text-slate-900 dark:text-white">
                  {frequency === 'full'
                    ? 'Total Repayment'
                    : frequency === 'weekly'
                      ? 'Weekly Instalment'
                      : 'Monthly Instalment'}
                </span>
                <span className="text-xl font-extrabold text-emerald-800 dark:text-emerald-400 font-mono-num">
                  {formatNgn(
                    frequency === 'full' ? calc.totalPayableNgn : calc.perInstalmentNgn
                  )}
                </span>
              </div>
              {frequency !== 'full' && (
                <>
                  <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 pt-1">
                    <span>Total Repayment</span>
                    <span className="font-bold font-mono-num text-slate-800 dark:text-slate-200">
                      {formatNgn(calc.totalPayableNgn)}
                    </span>
                  </div>
                  {calc.finalInstalmentNgn !== calc.perInstalmentNgn && (
                    <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Final Period (rounding adjustment)</span>
                      <span className="font-semibold font-mono-num text-slate-800 dark:text-slate-200">
                        {formatNgn(calc.finalInstalmentNgn)}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('packages')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 cursor-pointer"
            >
              Browse &amp; Apply for Solar Packages
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="lg:col-span-6 bg-white dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Schedule Breakdown ({activePkg.name})
            </h3>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm max-h-[380px] overflow-y-auto pr-1">
              {calc.schedule.map((row) => (
                <div key={row.instalmentNumber} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-slate-100">{row.label}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                      Due: {row.dueDate}
                    </p>
                  </div>
                  <span className="font-bold font-mono-num text-emerald-800 dark:text-emerald-400">
                    {formatNgn(row.amountNgn)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Reassuring Guarantee Banner */}
      <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35 p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2.5 text-emerald-950 dark:text-emerald-100">
          <Lock className="w-6 h-6 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <h2 className="text-xl font-extrabold">
            100% Locked Price · Early Payoff Allowed · Verified Before Release
          </h2>
        </div>
        <p className="text-sm text-emerald-950/90 dark:text-emerald-200/90 leading-relaxed max-w-4xl">
          {STRICT_RELEASE_POLICY_COPY} Once you start your plan, your solar system price is
          locked—even if market prices rise tomorrow.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {[
            'No hidden fees: any approved service charge is shown upfront and applied once.',
            'Early payoff allowed: clear your remaining balance anytime for immediate delivery or branch pickup.',
            'Sealed RCP-* official receipt issued automatically for every single verified payment.',
          ].map((rule) => (
            <div key={rule} className="rounded-xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900/80 p-4 flex items-start gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{rule}</span>
            </div>
          ))}
        </div>
        <div className="pt-2 flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span>
            Once your balance reaches ₦0, your order status updates to{' '}
            <strong>PAYMENT COMPLETED — READY FOR FULFILMENT</strong> and our team schedules dispatch
            and installation promptly.
          </span>
        </div>
      </div>
    </div>
  );
}

