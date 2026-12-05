import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Heart,
  Info,
  Lock,
  Share2,
  Zap,
} from 'lucide-react';
import { ProductVisual } from '../components/ProductVisual';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import type { PageRoute, PaymentFrequency, SolarPackage } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
  MONTHLY_PRESET_DURATIONS,
  resolveInitialDepositPercent,
  WEEKLY_PRESET_DURATIONS,
} from '../utils/instalments';

interface PackageDetailPageProps {
  pkg: SolarPackage;
  initialDuration?: number;
  onNavigate: (route: PageRoute, section?: string) => void;
}

export function PackageDetailPage({
  pkg,
  initialDuration = 12,
  onNavigate,
}: PackageDetailPageProps) {
  const { storeSettings } = useStore();
  const {
    setPackageSelection,
    setCheckoutMode,
    isPackageWishlisted,
    toggleWishlistPackage,
  } = useCart();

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
  const [expandedPlans, setExpandedPlans] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const monthlyScrollRef = useRef<HTMLDivElement | null>(null);
  const weeklyScrollRef = useRef<HTMLDivElement | null>(null);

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

  const depositPct = resolveInitialDepositPercent(
    pkg.initialDepositPercent,
    storeSettings.defaultInitialDepositPercent
  );
  const adminChargePct = pkg.adminChargePercent ?? storeSettings.defaultAdminChargePercent ?? 0;
  const monthlyMarkupPct = pkg.monthlyMarkupPercent ?? storeSettings.monthlyMarkupPercent ?? 2.0;
  const weeklyMarkupPct = pkg.weeklyMarkupPercent ?? storeSettings.weeklyMarkupPercent ?? 0.5;

  const monthlyPlanList = useMemo(() => {
    const monthsPool = expandedPlans
      ? Array.from({ length: maxAllowedMonths }, (_, i) => i + 1)
      : MONTHLY_PRESET_DURATIONS.filter((m) => m <= maxAllowedMonths);
    const list = monthsPool.length > 0 ? monthsPool : [maxAllowedMonths];
    return list.map((m) =>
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
  }, [
    expandedPlans,
    maxAllowedMonths,
    pkg.priceNgn,
    pkg.instalmentSurchargeNgn,
    monthlyMarkupPct,
    weeklyMarkupPct,
    depositPct,
    adminChargePct,
  ]);

  const weeklyPlanList = useMemo(() => {
    const weeksPool = expandedPlans
      ? [2, 4, 6, 8, 10, 12, 16, 20, 24, 30, 36, 44, 52].filter((w) => w <= maxAllowedWeeks)
      : WEEKLY_PRESET_DURATIONS.filter((w) => w <= maxAllowedWeeks);
    const list = weeksPool.length > 0 ? weeksPool : [Math.min(4, maxAllowedWeeks)];
    return list.map((w) =>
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
  }, [
    expandedPlans,
    maxAllowedWeeks,
    pkg.priceNgn,
    pkg.instalmentSurchargeNgn,
    monthlyMarkupPct,
    weeklyMarkupPct,
    depositPct,
    adminChargePct,
  ]);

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

  const wishlisted = isPackageWishlisted(pkg.id);

  const handleBuyOnce = () => {
    setPackageSelection({
      pkg,
      paymentFrequency: 'full',
      durationCount: 1,
      durationMonths: 1,
    });
    setCheckoutMode('package');
    onNavigate('checkout');
  };

  const handleProceedSelected = () => {
    setPackageSelection({
      pkg,
      paymentFrequency,
      durationCount: calculation.durationCount,
      durationMonths: calculation.durationMonths,
    });
    setCheckoutMode('package');
    onNavigate('checkout');
  };

  const handleShare = async () => {
    const text = `${pkg.name} (${pkg.capacityKva}) — ${formatNgn(pkg.priceNgn)} on OFFNOT ENERGY`;
    try {
      if (navigator.share) {
        await navigator.share({ title: pkg.name, text, url: window.location.href });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${text} · ${window.location.href}`);
      }
      setShareNote('Solar package details copied to clipboard.');
      setTimeout(() => setShareNote(''), 2500);
    } catch {
      // cancelled share
    }
  };

  const scrollRow = (ref: React.RefObject<HTMLDivElement | null>) => {
    if (ref.current) {
      ref.current.scrollBy({ left: 220, behavior: 'smooth' });
    }
  };

  return (
    <div className="bg-slate-50/70 dark:bg-slate-950 min-h-screen pb-14">
      {/* Sticky Top Back Bar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-14 sm:top-16 z-30">
        <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-12 sm:h-14 flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('packages')}
            className="min-h-[40px] min-w-[40px] -ml-2 px-2 rounded-lg inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Back to Solar Packages"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="hidden sm:inline text-xs font-bold">Packages</span>
          </button>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
            {pkg.name}
          </h1>
        </div>
      </div>

      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start">
        {/* Left: Showcase Image */}
        <div className="lg:col-span-5 lg:sticky lg:top-32 space-y-4">
          <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xs">
            <ProductVisual
              imageUrl={pkg.imageUrl}
              alt={pkg.name}
              category="Solar Package"
              capacityLabel={pkg.capacityKva}
              priority
              className="w-full h-64 sm:h-80 lg:h-[420px]"
            />
            <span className="absolute bottom-3 right-3 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-bold font-mono-num">
              1/1
            </span>
          </div>

          <div className="hidden lg:flex rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35 p-4 items-start gap-3 text-xs text-emerald-950 dark:text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Strict OFFNOT ENERGY Policy:</strong> Delivery, dispatch, and engineering
              installation strictly begin after 100% of the total package balance is completed.
            </p>
          </div>
        </div>

        {/* Right: Overview + Plan Setup + More Description */}
        <div className="lg:col-span-7 space-y-4 sm:space-y-5 min-w-0">
          {/* Card 1: Package Overview */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                OFFNOT ENERGY · <span className="text-slate-600 dark:text-slate-300">{pkg.capacityKva} Complete Package</span>
              </p>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleWishlistPackage(pkg.id)}
                  aria-label={wishlisted ? 'Remove from Wishlist' : 'Save to Wishlist'}
                  className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 flex items-center justify-center hover:bg-orange-50 dark:hover:bg-orange-950/50 cursor-pointer"
                >
                  <Heart
                    className={`w-4 h-4 ${
                      wishlisted
                        ? 'text-orange-600 dark:text-orange-400 fill-orange-600 dark:fill-orange-400'
                        : 'text-orange-600 dark:text-orange-400'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  aria-label="Share solar package"
                  className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 flex items-center justify-center cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {shareNote && (
              <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                {shareNote}
              </p>
            )}

            <div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug">
                {pkg.name}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
                {pkg.description}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <div>
                <span className="text-2xl sm:text-3xl font-extrabold text-orange-600 dark:text-orange-400 font-mono-num">
                  {formatNgn(pkg.priceNgn)}
                </span>
                <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                  Exact listed price on full payment (₦0 extra charge)
                </p>
              </div>

              <button
                type="button"
                onClick={handleBuyOnce}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
              >
                Buy Now, Once!
              </button>
            </div>

            {pkg.loadCapacity && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/75 dark:bg-emerald-950/35 p-3.5 text-xs sm:text-sm text-emerald-950 dark:text-emerald-100 flex items-start gap-2.5">
                <Zap className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold uppercase text-[11px] tracking-wider text-emerald-800 dark:text-emerald-300 mb-0.5">
                    What This Solar Package Can Carry
                  </p>
                  <p className="leading-relaxed">{pkg.loadCapacity}</p>
                </div>
              </div>
            )}
          </section>

          {/* Card 2: Plan Setup (2-row Monthly + Weekly selectable cards + Expanded View) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Plan setup
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Progressive 1-Year Plans: +{monthlyMarkupPct}%/mo or +{weeklyMarkupPct}%/wk ·
                  shorter duration adds less
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExpandedPlans((p) => !p)}
                className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer shrink-0"
              >
                <span>{expandedPlans ? 'Compact view' : 'Expanded view'}</span>
                {expandedPlans ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* Monthly Plan Cards */}
            <div className="relative">
              <div
                ref={monthlyScrollRef}
                className={
                  expandedPlans
                    ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5'
                    : 'flex gap-2.5 overflow-x-auto pb-1.5 pr-8'
                }
              >
                {monthlyPlanList.map((plan) => {
                  const active =
                    paymentFrequency === 'monthly' && durationCount === plan.durationCount;
                  return (
                    <button
                      key={`pkg-m-${plan.durationCount}`}
                      type="button"
                      onClick={() => {
                        setPaymentFrequency('monthly');
                        setDurationCount(plan.durationCount);
                      }}
                      className={`${
                        expandedPlans ? 'w-full' : 'min-w-[144px] sm:min-w-[154px] shrink-0'
                      } rounded-xl border p-3 text-left transition-all cursor-pointer flex flex-col justify-between ${
                        active
                          ? 'border-emerald-700 bg-emerald-50/75 dark:bg-emerald-950/40 ring-1 ring-emerald-700'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-emerald-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                          {plan.durationCount} {plan.durationCount === 1 ? 'month' : 'months'}
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            active
                              ? 'border-emerald-700 bg-emerald-700 text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {active && <Check className="w-2.5 h-2.5" />}
                        </span>
                      </div>
                      <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white font-mono-num">
                        {formatNgn(plan.periodInstalmentNgn)}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {plan.initialDepositPercent > 0 && plan.durationCount > 1
                          ? `per mo after 1st (${formatNgn(plan.initialDepositNgn)})`
                          : 'per month'}
                      </p>
                      <span className="mt-2 inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                        Installed after 100% pay
                      </span>
                    </button>
                  );
                })}
              </div>
              {!expandedPlans && (
                <button
                  type="button"
                  onClick={() => scrollRow(monthlyScrollRef)}
                  aria-label="Scroll monthly plans"
                  className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Weekly Plan Cards */}
            <div className="relative">
              <div
                ref={weeklyScrollRef}
                className={
                  expandedPlans
                    ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5'
                    : 'flex gap-2.5 overflow-x-auto pb-1.5 pr-8'
                }
              >
                {weeklyPlanList.map((plan) => {
                  const active =
                    paymentFrequency === 'weekly' && durationCount === plan.durationCount;
                  return (
                    <button
                      key={`pkg-w-${plan.durationCount}`}
                      type="button"
                      onClick={() => {
                        setPaymentFrequency('weekly');
                        setDurationCount(plan.durationCount);
                      }}
                      className={`${
                        expandedPlans ? 'w-full' : 'min-w-[144px] sm:min-w-[154px] shrink-0'
                      } rounded-xl border p-3 text-left transition-all cursor-pointer flex flex-col justify-between ${
                        active
                          ? 'border-orange-600 bg-orange-50/75 dark:bg-orange-950/35 ring-1 ring-orange-600'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-orange-500/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs text-slate-600 dark:text-slate-300 font-medium">
                          {plan.durationCount} weeks
                        </span>
                        <span
                          className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            active
                              ? 'border-orange-600 bg-orange-600 text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {active && <Check className="w-2.5 h-2.5" />}
                        </span>
                      </div>
                      <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white font-mono-num">
                        {formatNgn(plan.periodInstalmentNgn)}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {plan.initialDepositPercent > 0 && plan.durationCount > 1
                          ? `per wk after 1st (${formatNgn(plan.initialDepositNgn)})`
                          : 'per week'}
                      </p>
                      <span className="mt-2 inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300">
                        Installed after 100% pay
                      </span>
                    </button>
                  );
                })}
              </div>
              {!expandedPlans && (
                <button
                  type="button"
                  onClick={() => scrollRow(weeklyScrollRef)}
                  aria-label="Scroll weekly plans"
                  className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Live Selected Plan Calculation + Checkout CTA */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-xs">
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
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm">
                <span className="font-bold text-slate-900 dark:text-white">Total Payable</span>
                <span className="font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                  {formatNgn(calculation.totalPayableNgn)}
                </span>
              </div>
              {paymentFrequency !== 'full' && calculation.durationCount > 1 && (
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 space-y-1">
                  <div className="flex justify-between text-xs font-bold text-slate-900 dark:text-white">
                    <span>
                      {paymentFrequency === 'weekly' ? 'Week 1' : 'Month 1'} Deposit
                      {calculation.initialDepositPercent > 0
                        ? ` (${calculation.initialDepositPercent}%)`
                        : ''}
                    </span>
                    <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatNgn(calculation.initialDepositNgn)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                    <span>
                      Remaining {calculation.durationCount - 1}{' '}
                      {paymentFrequency === 'weekly' ? 'weeks' : 'months'}
                    </span>
                    <span className="font-mono-num font-semibold">
                      {formatNgn(calculation.periodInstalmentNgn)}/
                      {paymentFrequency === 'weekly' ? 'wk' : 'mo'}
                    </span>
                  </div>
                </div>
              )}

              <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleProceedSelected}
                  className="flex-1 py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>
                    {paymentFrequency === 'full'
                      ? 'Proceed to Full-Payment Checkout'
                      : `Start ${calculation.durationCount}-${paymentFrequency === 'weekly' ? 'Week' : 'Month'} Plan (1st Pay ${formatNgn(calculation.initialDepositNgn)})`}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowSchedule((s) => !s)}
                  className="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-white dark:hover:bg-slate-900 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Calendar className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  {showSchedule ? 'Hide Schedule' : `Schedule (${calculation.schedule.length})`}
                </button>
              </div>

              {showSchedule && (
                <div className="mt-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 max-h-56 overflow-y-auto">
                  {calculation.schedule.map((item) => (
                    <div
                      key={item.instalmentNumber}
                      className="px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {item.label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                          Due: {item.dueDate}
                        </p>
                      </div>
                      <span className="font-bold font-mono-num text-slate-900 dark:text-slate-100">
                        {formatNgn(item.amountNgn)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Card 3: More Description (Clean Key-Value Specs) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              More description
            </h3>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm border-t border-slate-100 dark:border-slate-800">
              {[
                { label: 'System Capacity', value: pkg.capacityKva },
                { label: 'Inverter Capacity', value: pkg.inverterCapacity },
                { label: 'Battery Capacity', value: pkg.batteryCapacity },
                { label: 'Battery Technology', value: pkg.batteryTechnology },
                { label: 'Solar Panels', value: `${pkg.panelQuantity} × ${pkg.panelWattage}` },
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
                  className="py-3 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-4"
                >
                  <span className="sm:col-span-4 font-semibold text-slate-500 dark:text-slate-400">
                    {row.label}
                  </span>
                  <span className="sm:col-span-8 text-slate-900 dark:text-slate-100 break-words">
                    {row.value}
                  </span>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('policies', 'instalment')}
              className="inline-flex items-center gap-2 text-xs font-semibold text-orange-700 dark:text-orange-400 hover:underline pt-1 cursor-pointer"
            >
              <Info className="w-4 h-4 shrink-0" />
              <span>
                Click to read full instalment, pay-before-delivery &amp; after-sales terms.
              </span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
