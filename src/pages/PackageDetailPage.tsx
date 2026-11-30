import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import { ProductVisual } from '../components/ProductVisual';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import type { PageRoute, PaymentFrequency, SolarPackage } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
  MONTHLY_PRESET_DURATIONS,
  WEEKLY_PRESET_DURATIONS,
} from '../utils/instalments';

interface PackageDetailPageProps {
  pkg: SolarPackage;
  initialDuration?: number;
  onNavigate: (route: PageRoute) => void;
}

export function PackageDetailPage({
  pkg,
  initialDuration = 12,
  onNavigate,
}: PackageDetailPageProps) {
  const { storeSettings } = useStore();
  const { setPackageSelection, setCheckoutMode } = useCart();

  const allowedDurations = useMemo(() => {
    const raw = pkg.allowedDurations?.length
      ? pkg.allowedDurations
      : storeSettings.allowedDurations || [1, 2, 3, 4, 5, 6, 9, 12];
    const clean = raw.filter((d) => d >= 1 && d <= 12);
    return clean.length > 0 ? clean.sort((a, b) => a - b) : [1, 2, 3, 4, 5, 6, 9, 12];
  }, [pkg.allowedDurations, storeSettings.allowedDurations]);

  const maxAllowedMonths = useMemo(() => Math.max(...allowedDurations, 1), [allowedDurations]);
  const maxAllowedWeeks = useMemo(
    () => (maxAllowedMonths === 12 ? 52 : Math.min(52, Math.max(4, maxAllowedMonths * 4))),
    [maxAllowedMonths]
  );

  const [paymentFrequency, setPaymentFrequency] = useState<PaymentFrequency>(() =>
    initialDuration === 1 ? 'full' : 'monthly'
  );
  const [durationCount, setDurationCount] = useState<number>(() =>
    initialDuration === 1
      ? 1
      : allowedDurations.includes(initialDuration)
        ? initialDuration
        : maxAllowedMonths
  );

  useEffect(() => {
    if (initialDuration === 1) {
      setPaymentFrequency('full');
      setDurationCount(1);
    } else {
      setPaymentFrequency('monthly');
      setDurationCount(
        allowedDurations.includes(initialDuration) ? initialDuration : maxAllowedMonths
      );
    }
  }, [pkg.id, initialDuration, allowedDurations, maxAllowedMonths]);

  const depositPct = pkg.initialDepositPercent ?? storeSettings.defaultInitialDepositPercent ?? 0;
  const adminChargePct = pkg.adminChargePercent ?? storeSettings.defaultAdminChargePercent ?? 0;
  const monthlyMarkupPct = pkg.monthlyMarkupPercent ?? storeSettings.monthlyMarkupPercent ?? 2.0;
  const weeklyMarkupPct = pkg.weeklyMarkupPercent ?? storeSettings.weeklyMarkupPercent ?? 0.5;

  const calculation = useMemo(
    () =>
      calculateInstalmentPlan({
        basePriceNgn: pkg.priceNgn,
        durationMonths:
          paymentFrequency === 'weekly'
            ? Math.min(12, Math.max(1, Math.ceil(durationCount / 4.333)))
            : paymentFrequency === 'full'
              ? 1
              : durationCount,
        paymentFrequency,
        durationCount: paymentFrequency === 'full' ? 1 : durationCount,
        monthlyMarkupPercent: monthlyMarkupPct,
        weeklyMarkupPercent: weeklyMarkupPct,
        instalmentSurchargeNgn: pkg.instalmentSurchargeNgn,
        initialDepositPercent: depositPct,
        adminChargePercent: adminChargePct,
      }),
    [
      pkg.priceNgn,
      pkg.instalmentSurchargeNgn,
      paymentFrequency,
      durationCount,
      monthlyMarkupPct,
      weeklyMarkupPct,
      depositPct,
      adminChargePct,
    ]
  );

  const comparisonRows = useMemo(() => {
    const monthlyTiers = MONTHLY_PRESET_DURATIONS.filter(
      (m) => m <= maxAllowedMonths
    ).map((m) =>
      calculateInstalmentPlan({
        basePriceNgn: pkg.priceNgn,
        durationMonths: m,
        paymentFrequency: 'monthly',
        durationCount: m,
        monthlyMarkupPercent: monthlyMarkupPct,
        weeklyMarkupPercent: weeklyMarkupPct,
        instalmentSurchargeNgn: pkg.instalmentSurchargeNgn,
        initialDepositPercent: depositPct,
        adminChargePercent: adminChargePct,
      })
    );

    const weeklyTiers = [4, 12, 24, 52]
      .filter((w) => w <= maxAllowedWeeks)
      .map((w) =>
        calculateInstalmentPlan({
          basePriceNgn: pkg.priceNgn,
          durationMonths: Math.min(12, Math.max(1, Math.ceil(w / 4.333))),
          paymentFrequency: 'weekly',
          durationCount: w,
          monthlyMarkupPercent: monthlyMarkupPct,
          weeklyMarkupPercent: weeklyMarkupPct,
          instalmentSurchargeNgn: pkg.instalmentSurchargeNgn,
          initialDepositPercent: depositPct,
          adminChargePercent: adminChargePct,
        })
      );

    const fullRow = calculateInstalmentPlan({
      basePriceNgn: pkg.priceNgn,
      durationMonths: 1,
      paymentFrequency: 'full',
      durationCount: 1,
    });

    return [fullRow, ...monthlyTiers, ...weeklyTiers];
  }, [
    maxAllowedMonths,
    maxAllowedWeeks,
    pkg.priceNgn,
    pkg.instalmentSurchargeNgn,
    monthlyMarkupPct,
    weeklyMarkupPct,
    depositPct,
    adminChargePct,
  ]);

  const handleProceed = () => {
    setPackageSelection({
      pkg,
      paymentFrequency,
      durationCount: calculation.durationCount,
      durationMonths: calculation.durationMonths,
    });
    setCheckoutMode('package');
    onNavigate('checkout');
  };

  const weeklyPresets = WEEKLY_PRESET_DURATIONS.filter((w) => w <= maxAllowedWeeks);

  return (
    <div className="w-full max-w-[1760px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      <button
        type="button"
        onClick={() => onNavigate('packages')}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-emerald-700 dark:hover:text-emerald-400 mb-6 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Solar Packages
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        {/* Left: Visual & Full Technical Specifications */}
        <div className="lg:col-span-7 space-y-8 min-w-0">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
            <ProductVisual
              imageUrl={pkg.imageUrl}
              alt={pkg.name}
              category="Solar Package"
              capacityLabel={pkg.capacityKva}
              className="w-full h-64 sm:h-96"
            />
          </div>

          <div>
            <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-1">
              {pkg.capacityKva} Complete Solar System
            </p>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3">
              {pkg.name}
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              {pkg.description}
            </p>
          </div>

          {pkg.loadCapacity && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/75 dark:bg-emerald-950/35 p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 mb-1.5">
                What This Solar Package Can Carry
              </p>
              <p className="text-sm text-emerald-950 dark:text-emerald-100 leading-relaxed font-medium">
                {pkg.loadCapacity}
              </p>
            </div>
          )}

          {/* Detailed Specifications Grid */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                System Specifications
              </h2>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {[
                { label: 'System Capacity', value: pkg.capacityKva },
                { label: 'Inverter Capacity', value: pkg.inverterCapacity },
                { label: 'Battery Capacity', value: pkg.batteryCapacity },
                { label: 'Battery Technology', value: pkg.batteryTechnology },
                { label: 'Solar Panel Quantity', value: `${pkg.panelQuantity} Units` },
                { label: 'Solar Panel Wattage', value: pkg.panelWattage },
                {
                  label: 'What It Can Carry',
                  value: pkg.loadCapacity || 'Contact our engineers for custom load sizing',
                },
                { label: 'Accessories Included', value: pkg.accessoriesIncluded },
                { label: 'Installation Details', value: pkg.installationDetails },
                { label: 'Warranty Information', value: pkg.warrantyInfo },
              ].map((row) => (
                <div
                  key={row.label}
                  className="px-6 py-3.5 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4"
                >
                  <span className="sm:col-span-4 font-semibold text-slate-600 dark:text-slate-400">
                    {row.label}
                  </span>
                  <span className="sm:col-span-8 text-slate-900 dark:text-slate-100">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* All Duration Comparison Table (Progressive Up to 1 Year) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Progressive Payment Plan Comparison (Full Pay, Weekly &amp; Monthly up to 1 Year)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Full payment adds ₦0. Shorter plans add a smaller amount; longer durations add more.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/40 text-xs text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 sm:px-6 py-3 font-semibold">Plan</th>
                    <th className="px-4 sm:px-6 py-3 font-semibold">Added Fee</th>
                    <th className="px-4 sm:px-6 py-3 font-semibold">Total Payable</th>
                    <th className="px-4 sm:px-6 py-3 font-semibold">Per Installment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {comparisonRows.map((row) => {
                    const isActive =
                      paymentFrequency === row.paymentFrequency &&
                      (paymentFrequency === 'full' || durationCount === row.durationCount);
                    return (
                      <tr
                        key={`${row.paymentFrequency}-${row.durationCount}`}
                        onClick={() => {
                          setPaymentFrequency(row.paymentFrequency);
                          setDurationCount(row.durationCount);
                        }}
                        className={`cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/40 font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 sm:px-6 py-3 text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {row.paymentFrequency === 'full'
                            ? 'Full Payment'
                            : row.paymentFrequency === 'weekly'
                              ? `${row.durationCount} Weeks`
                              : `${row.durationCount} Month${row.durationCount > 1 ? 's' : ''}`}
                        </td>
                        <td className="px-4 sm:px-6 py-3 font-mono-num text-orange-700 dark:text-orange-400 whitespace-nowrap">
                          {row.paymentFrequency === 'full'
                            ? '₦0 (Exact Price)'
                            : `+${formatNgn(row.instalmentSurchargeNgn)}`}
                        </td>
                        <td className="px-4 sm:px-6 py-3 font-mono-num text-slate-700 dark:text-slate-200 whitespace-nowrap">
                          {formatNgn(row.totalPayableNgn)}
                        </td>
                        <td className="px-4 sm:px-6 py-3 font-mono-num text-emerald-800 dark:text-emerald-400 font-bold whitespace-nowrap">
                          {row.paymentFrequency === 'full'
                            ? formatNgn(row.totalPayableNgn)
                            : `${formatNgn(row.periodInstalmentNgn)}/${row.paymentFrequency === 'weekly' ? 'wk' : 'mo'}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right: Interactive 1-Year Weekly / Monthly Instalment Calculator */}
        <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-5 min-w-0">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm space-y-5">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Full Payment Package Price
              </p>
              <p className="text-3xl font-extrabold text-slate-900 dark:text-white font-mono-num">
                {formatNgn(pkg.priceNgn)}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Progressive markup: +{monthlyMarkupPct}%/month or +{weeklyMarkupPct}%/week
              </p>
            </div>

            {/* 3 Payment Modes */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-2">
                1. Choose Payment Mode
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'full', label: 'Full Pay (₦0)' },
                    { id: 'monthly', label: `Monthly (1–${maxAllowedMonths}m)` },
                    { id: 'weekly', label: `Weekly (2–${maxAllowedWeeks}w)` },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      setPaymentFrequency(mode.id);
                      if (mode.id === 'full') {
                        setDurationCount(1);
                      } else if (mode.id === 'monthly') {
                        setDurationCount((prev) =>
                          prev >= 1 && prev <= maxAllowedMonths
                            ? prev
                            : Math.min(3, maxAllowedMonths)
                        );
                      } else {
                        setDurationCount((prev) =>
                          prev >= 2 && prev <= maxAllowedWeeks
                            ? prev
                            : Math.min(12, maxAllowedWeeks)
                        );
                      }
                    }}
                    className={`py-2.5 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                      paymentFrequency === mode.id
                        ? 'border-emerald-700 bg-emerald-700 text-white'
                        : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            {paymentFrequency !== 'full' && (
              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide">
                  2. Choose{' '}
                  {paymentFrequency === 'weekly'
                    ? `Number of Weeks (2–${maxAllowedWeeks})`
                    : `Number of Months (1–${maxAllowedMonths})`}
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(paymentFrequency === 'weekly'
                    ? weeklyPresets
                    : allowedDurations.length
                      ? allowedDurations
                      : MONTHLY_PRESET_DURATIONS
                  ).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setDurationCount(val)}
                      className={`py-2 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                        durationCount === val
                          ? 'border-orange-600 bg-orange-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {val}
                      {paymentFrequency === 'weekly' ? ' Wks' : val === 1 ? ' Mo' : ' Mos'}
                    </button>
                  ))}
                </div>
                <select
                  value={durationCount}
                  onChange={(e) => setDurationCount(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100"
                >
                  {Array.from(
                    {
                      length: paymentFrequency === 'weekly' ? maxAllowedWeeks - 1 : maxAllowedMonths,
                    },
                    (_, i) => (paymentFrequency === 'weekly' ? i + 2 : i + 1)
                  ).map((n) => (
                    <option key={n} value={n}>
                      {n}{' '}
                      {paymentFrequency === 'weekly'
                        ? 'Weeks'
                        : n === 1
                          ? 'Month'
                          : 'Months'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Live Calculation Summary */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Package Base Price</span>
                <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                  {formatNgn(calculation.basePriceNgn)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Selected Plan</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {paymentFrequency === 'full'
                    ? 'Full Payment (100%)'
                    : paymentFrequency === 'weekly'
                      ? `${calculation.durationCount} Weeks (Weekly)`
                      : `${calculation.durationCount} Month${calculation.durationCount > 1 ? 's' : ''} (Monthly)`}
                </span>
              </div>
              {calculation.instalmentSurchargeNgn > 0 && (
                <div className="flex justify-between text-orange-700 dark:text-orange-400">
                  <span>Progressive Plan Fee</span>
                  <span className="font-semibold font-mono-num">
                    +{formatNgn(calculation.instalmentSurchargeNgn)}
                  </span>
                </div>
              )}
              {calculation.adminChargeNgn > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600 dark:text-slate-300">
                    Admin Charge ({calculation.adminChargePercent}%)
                  </span>
                  <span className="font-semibold font-mono-num text-slate-900 dark:text-white">
                    {formatNgn(calculation.adminChargeNgn)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 dark:border-slate-700 pt-2">
                <span className="text-slate-700 dark:text-slate-200 font-semibold">
                  {paymentFrequency === 'full'
                    ? 'Amount Due Now'
                    : paymentFrequency === 'weekly'
                      ? 'Weekly Instalment'
                      : 'Monthly Instalment'}
                </span>
                <span className="text-lg font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                  {formatNgn(
                    paymentFrequency === 'full'
                      ? calculation.totalPayableNgn
                      : calculation.periodInstalmentNgn
                  )}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span>Total Payable Upon Order</span>
                <span className="font-mono-num font-semibold text-orange-700 dark:text-orange-400">
                  {formatNgn(calculation.totalPayableNgn)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                <span>First Payment Date</span>
                <span className="font-mono-num">{calculation.nextPaymentDueDate}</span>
              </div>
            </div>

            {/* Payment Schedule Preview */}
            <div>
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                Payment Schedule ({calculation.schedule.length}{' '}
                {calculation.schedule.length === 1 ? 'Payment' : 'Instalments'})
              </h3>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-60 overflow-y-auto">
                {calculation.schedule.map((item) => (
                  <div
                    key={item.instalmentNumber}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.label}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 font-mono-num">
                        Due: {item.dueDate}
                      </p>
                    </div>
                    <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                      {formatNgn(item.amountNgn)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Strict Delivery Policy Notice */}
            <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-4 text-xs text-orange-950 dark:text-orange-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-bold">
                <Lock className="w-4 h-4 text-orange-700 dark:text-orange-400" />
                PAY FULLY BEFORE DELIVERY AND INSTALLATION
              </div>
              <p className="leading-relaxed">
                {paymentFrequency !== 'full'
                  ? 'Instalment applications are subject to management approval. Delivery, dispatch, and professional installation are strictly withheld until 100% of all instalments are completed.'
                  : 'Full payment unlocks immediate scheduling for delivery and professional installation.'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleProceed}
              className="w-full py-3.5 px-5 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {paymentFrequency === 'full'
                ? 'Proceed to Full-Payment Checkout'
                : `Apply for ${calculation.durationCount}-${paymentFrequency === 'weekly' ? 'Week' : 'Month'} Plan`}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="flex items-start gap-2 text-xs text-slate-500 dark:text-slate-400">
              {paymentFrequency !== 'full' ? (
                <>
                  <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>Management approval required before first instalment collection.</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>100% full payment qualifies immediately for delivery scheduling.</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
