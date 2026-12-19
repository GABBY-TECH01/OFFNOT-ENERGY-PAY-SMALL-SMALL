import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Calculator, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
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
        <p className="text-xs font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase mb-2">
          OFFNOT ENERGY Instalment System
        </p>
        <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 dark:text-white mb-4">
          How Weekly &amp; Monthly Solar Instalments Work
        </h1>
        <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
          OFFNOT ENERGY makes reliable solar systems and eligible solar hardware accessible without
          hidden surprises. Pay outright with <strong>{payOncePct}% instalment service charge</strong>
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
          . Any approved service charge is calculated <strong>once</strong> on the original price—never compounded.
        </p>
      </div>

      {/* 4 Simple Steps */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[
          {
            num: '01',
            title: 'Choose your preferred solar package or eligible hardware',
            body: 'Select from our complete solar packages or individual inverters, batteries, and panels priced from ₦100,000+.',
          },
          {
            num: '02',
            title: `Choose Pay Once (${payOncePct}%) or Weekly / Monthly Plan`,
            body: `Each repayment duration has its own transparent approved percentage calculated once against the original price—no compounding. Pay Once currently applies ${payOncePct}%.`,
          },
          {
            num: '03',
            title: 'Complete payments with automated reminders & receipts',
            body: 'Start immediately by paying your 1st instalment via Paystack Titan or verified bank transfer, with verified Naira receipts for every payment.',
          },
          {
            num: '04',
            title: 'Receive delivery & professional installation after full payment',
            body: STRICT_RELEASE_POLICY_COPY,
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
            <div className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-400 uppercase tracking-wider">
              <Calculator className="w-4 h-4" />
              Interactive Instalment Plan Preview
            </div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
              Calculate Your Weekly or Monthly Plan
            </h2>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Choose Solar Package
              </label>
              <select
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

      {/* Strict Policy Banner */}
      <div className="rounded-2xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/35 p-6 sm:p-8 space-y-4">
        <div className="flex items-center gap-2.5 text-orange-950 dark:text-orange-200">
          <Lock className="w-6 h-6 text-orange-700 dark:text-orange-400" />
          <h2 className="text-xl font-extrabold">
            Strict Policy: PAY FULLY BEFORE DELIVERY AND INSTALLATION
          </h2>
        </div>
        <p className="text-sm text-orange-950/90 dark:text-orange-200/90 leading-relaxed max-w-4xl">
          {STRICT_RELEASE_POLICY_COPY}
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {[
            'No delivery or dispatch before 100% payment completion.',
            'No engineering installation before 100% payment verification.',
            'Every payment milestone issues an official verified receipt.',
          ].map((rule) => (
            <div key={rule} className="rounded-xl bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-900 p-4 flex items-start gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{rule}</span>
            </div>
          ))}
        </div>
        <div className="pt-2 flex items-center gap-2 text-xs text-orange-900 dark:text-orange-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
          <span>
            Once your balance reaches ₦0, your order status updates to{' '}
            <strong>PAYMENT COMPLETED — READY FOR FULFILMENT</strong> and our team schedules dispatch
            and installation.
          </span>
        </div>
      </div>
    </div>
  );
}

