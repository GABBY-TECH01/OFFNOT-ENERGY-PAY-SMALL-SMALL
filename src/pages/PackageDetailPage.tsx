import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Heart,
  Info,
  Lock,
  Share2,
  Zap,
} from 'lucide-react';
import { normalizeGalleryImageList } from '../utils/sanitize';
import { GalleryThumbnail, ProductVisual } from '../components/ProductVisual';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import {
  computeAuthoritativeInstalmentPricing,
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  MAX_MONTHLY_DURATION,
  resolveApprovedServiceChargePercent,
  resolveEffectiveItemPricingConfig,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { PageRoute, PaymentFrequency, SolarPackage } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
} from '../utils/instalments';

interface PackageDetailPageProps {
  pkg: SolarPackage;
  initialDuration?: number;
  onNavigate: (route: PageRoute, section?: string) => void;
  onBack?: () => void;
}

export function PackageDetailPage({
  pkg,
  initialDuration,
  onNavigate,
  onBack,
}: PackageDetailPageProps) {
  const { storeSettings } = useStore();
  const {
    setPackageSelection,
    setCheckoutMode,
    isPackageWishlisted,
    toggleWishlistPackage,
  } = useCart();

  const allowPkgInstalment = pkg.instalmentConfig?.allowInstalment !== false;
  const pricingConfig = useMemo(
    () =>
      resolveEffectiveItemPricingConfig(
        storeSettings.instalmentPricingConfig,
        pkg.instalmentConfig,
        pkg.allowedDurations
      ),
    [storeSettings.instalmentPricingConfig, pkg.instalmentConfig, pkg.allowedDurations]
  );
  const payOnceRatePct = resolveApprovedServiceChargePercent(pricingConfig, 'full', 1).percent;

  const activeMonthlyDurations = useMemo(
    () => (allowPkgInstalment ? getActiveMonthlyDurations(pricingConfig) : []),
    [allowPkgInstalment, pricingConfig]
  );

  const activeWeeklyDurations = useMemo(
    () => (allowPkgInstalment ? getActiveWeeklyDurations(pricingConfig) : []),
    [allowPkgInstalment, pricingConfig]
  );

  const maxAllowedMonths = useMemo(
    () => Math.max(...activeMonthlyDurations, 1),
    [activeMonthlyDurations]
  );

  const preferredMonthlyDuration = initialDuration ?? 4;

  const [paymentFrequency, setPaymentFrequency] = useState<PaymentFrequency>(() =>
    !allowPkgInstalment || initialDuration === 0
      ? 'full'
      : activeMonthlyDurations.length > 0
        ? 'monthly'
        : activeWeeklyDurations.length > 0
          ? 'weekly'
          : 'full'
  );
  const [durationCount, setDurationCount] = useState<number>(() =>
    !allowPkgInstalment || initialDuration === 0
      ? 1
      : activeMonthlyDurations.length > 0
        ? activeMonthlyDurations.includes(preferredMonthlyDuration)
          ? preferredMonthlyDuration
          : maxAllowedMonths
        : activeWeeklyDurations.length > 0
          ? activeWeeklyDurations[0]
          : 1
  );
  const [showComparisonTable, setShowComparisonTable] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const monthlyScrollRef = useRef<HTMLDivElement | null>(null);
  const weeklyScrollRef = useRef<HTMLDivElement | null>(null);

  const prevPkgContextRef = useRef<string>('');
  useEffect(() => {
    const contextKey = `${pkg.id}:${initialDuration ?? 'none'}:${allowPkgInstalment ? 1 : 0}`;
    const contextChanged = prevPkgContextRef.current !== contextKey;
    prevPkgContextRef.current = contextKey;

    if (!allowPkgInstalment || initialDuration === 0) {
      setPaymentFrequency('full');
      setDurationCount(1);
      return;
    }

    if (contextChanged) {
      if (initialDuration !== undefined && activeMonthlyDurations.includes(initialDuration)) {
        setPaymentFrequency('monthly');
        setDurationCount(initialDuration);
      } else if (activeMonthlyDurations.length > 0) {
        setPaymentFrequency('monthly');
        setDurationCount(
          activeMonthlyDurations.includes(preferredMonthlyDuration)
            ? preferredMonthlyDuration
            : maxAllowedMonths
        );
      } else if (activeWeeklyDurations.length > 0) {
        setPaymentFrequency('weekly');
        setDurationCount(activeWeeklyDurations[0]);
      } else {
        setPaymentFrequency('full');
        setDurationCount(1);
      }
      return;
    }

    // Live store settings changed while viewing the package: snap only if the active option was unchecked
    if (paymentFrequency === 'monthly') {
      if (activeMonthlyDurations.length === 0) {
        if (activeWeeklyDurations.length > 0) {
          setPaymentFrequency('weekly');
          setDurationCount(activeWeeklyDurations[0]);
        } else {
          setPaymentFrequency('full');
          setDurationCount(1);
        }
      } else if (!activeMonthlyDurations.includes(durationCount)) {
        setDurationCount(maxAllowedMonths);
      }
    } else if (paymentFrequency === 'weekly') {
      if (activeWeeklyDurations.length === 0) {
        if (activeMonthlyDurations.length > 0) {
          setPaymentFrequency('monthly');
          setDurationCount(maxAllowedMonths);
        } else {
          setPaymentFrequency('full');
          setDurationCount(1);
        }
      } else if (!activeWeeklyDurations.includes(durationCount)) {
        setDurationCount(activeWeeklyDurations[0]);
      }
    }
  }, [
    pkg.id,
    allowPkgInstalment,
    initialDuration,
    activeMonthlyDurations,
    activeWeeklyDurations,
    maxAllowedMonths,
    paymentFrequency,
    durationCount,
  ]);

  const monthlyPlanList = useMemo(() => {
    return activeMonthlyDurations.map((m) =>
      calculateInstalmentPlan({
        basePriceNgn: pkg.priceNgn,
        durationMonths: m,
        paymentFrequency: 'monthly',
        durationCount: m,
        pricingConfig,
      })
    );
  }, [activeMonthlyDurations, pkg.priceNgn, pricingConfig]);

  const weeklyPlanList = useMemo(() => {
    return activeWeeklyDurations.map((w) =>
      calculateInstalmentPlan({
        basePriceNgn: pkg.priceNgn,
        durationMonths: Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(w / 4.333))),
        paymentFrequency: 'weekly',
        durationCount: w,
        pricingConfig,
      })
    );
  }, [activeWeeklyDurations, pkg.priceNgn, pricingConfig]);

  const calculation = useMemo(
    () =>
      calculateInstalmentPlan({
        basePriceNgn: pkg.priceNgn,
        durationMonths:
          paymentFrequency === 'weekly'
            ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(durationCount / 4.333)))
            : paymentFrequency === 'full'
              ? 1
              : durationCount,
        paymentFrequency,
        durationCount: paymentFrequency === 'full' ? 1 : durationCount,
        pricingConfig,
      }),
    [pkg.priceNgn, paymentFrequency, durationCount, pricingConfig]
  );

  const comparisonRows = useMemo(() => {
    const payOnce = computeAuthoritativeInstalmentPricing({
      originalPriceNgn: pkg.priceNgn,
      paymentFrequency: 'full',
      durationCount: 1,
      pricingConfig,
    });
    const mRows = monthlyPlanList.map((p) => ({
      key: `pkg-m-${p.durationCount}`,
      label: `${p.durationCount} ${p.durationCount === 1 ? 'Month' : 'Months'}`,
      pct: p.approvedServiceChargePercent,
      charge: p.serviceChargeNgn,
      total: p.totalPayableNgn,
      perPeriod: `${formatNgn(p.periodInstalmentNgn)}/mo`,
      active: paymentFrequency === 'monthly' && durationCount === p.durationCount,
      onPick: () => {
        setPaymentFrequency('monthly');
        setDurationCount(p.durationCount);
      },
    }));
    const wRows = weeklyPlanList.map((p) => ({
      key: `pkg-w-${p.durationCount}`,
      label: `${p.durationCount} Weeks`,
      pct: p.approvedServiceChargePercent,
      charge: p.serviceChargeNgn,
      total: p.totalPayableNgn,
      perPeriod: `${formatNgn(p.periodInstalmentNgn)}/wk`,
      active: paymentFrequency === 'weekly' && durationCount === p.durationCount,
      onPick: () => {
        setPaymentFrequency('weekly');
        setDurationCount(p.durationCount);
      },
    }));
    return [
      {
        key: 'full',
        label: 'Pay Once (Outright)',
        pct: payOnce.approvedServiceChargePercent,
        charge: payOnce.serviceChargeNgn,
        total: payOnce.totalPayableNgn,
        perPeriod: `${formatNgn(payOnce.totalPayableNgn)} once`,
        active: paymentFrequency === 'full',
        onPick: () => {
          setPaymentFrequency('full');
          setDurationCount(1);
        },
      },
      ...mRows,
      ...wRows,
    ];
  }, [pkg.priceNgn, pricingConfig, monthlyPlanList, weeklyPlanList, paymentFrequency, durationCount]);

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

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else if (window.history.length > 1) {
      window.history.back();
    } else {
      onNavigate('packages');
    }
  };

  const galleryImages = useMemo(
    () => normalizeGalleryImageList(pkg.imageUrl, pkg.galleryImages),
    [pkg.imageUrl, pkg.galleryImages]
  );
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  useEffect(() => {
    setActiveImageIdx(0);
  }, [pkg.id, galleryImages.length]);

  const currentGalleryImage = galleryImages[activeImageIdx] || galleryImages[0] || '';
  const totalImages = galleryImages.length;

  return (
    <div className="bg-slate-50/70 dark:bg-slate-950 min-h-screen pb-14">
      {/* Sticky Top Back Bar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-14 sm:top-16 z-30">
        <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-12 sm:h-14 flex items-center gap-3">
          <button
            type="button"
            onClick={handleBack}
            className="min-h-[40px] min-w-[40px] -ml-2 px-2 rounded-lg inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Go back"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="hidden sm:inline text-xs font-bold">Back</span>
          </button>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
            {pkg.name}
          </h1>
        </div>
      </div>

      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start">
        {/* Left: Showcase Image Gallery */}
        <div className="lg:col-span-5 lg:sticky lg:top-32 space-y-4">
          <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xs">
            <ProductVisual
              imageUrl={currentGalleryImage}
              alt={`${pkg.name}${totalImages > 1 ? ` (Photo ${activeImageIdx + 1})` : ''}`}
              category="Solar Package"
              capacityLabel={pkg.capacityKva}
              priority
              isCatalogLoading={false}
              className="w-full h-64 sm:h-80 lg:h-[420px]"
            />
            {totalImages > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setActiveImageIdx((prev) => (prev - 1 + totalImages) % totalImages)
                  }
                  aria-label="Previous package image"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white shadow-sm flex items-center justify-center hover:bg-white cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveImageIdx((prev) => (prev + 1) % totalImages)}
                  aria-label="Next package image"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white shadow-sm flex items-center justify-center hover:bg-white cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
            <span className="absolute bottom-3 right-3 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-bold font-mono-num">
              {totalImages > 0 ? `${activeImageIdx + 1}/${totalImages}` : '0/0'}
            </span>
          </div>

          {totalImages > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {galleryImages.map((imgUrl, idx) => (
                <GalleryThumbnail
                  key={`${pkg.id}-thumb-${idx}`}
                  imageUrl={imgUrl}
                  alt={`View photo ${idx + 1} of ${totalImages}`}
                  active={idx === activeImageIdx}
                  onSelect={() => setActiveImageIdx(idx)}
                />
              ))}
            </div>
          )}

          <div className="hidden lg:flex rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35 p-4 items-start gap-3 text-xs text-emerald-950 dark:text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Strict OFFNOT ENERGY Release Policy:</strong> {STRICT_RELEASE_POLICY_COPY}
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
                  Original price · {payOnceRatePct}% service charge on Pay Once
                </p>
              </div>

              <button
                type="button"
                onClick={handleBuyOnce}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold shadow-xs cursor-pointer"
              >
                Pay Once ({payOnceRatePct}% Service Charge)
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

          {/* Card 2: Duration-Based Payment Plan Setup */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Choose Your Payment Plan
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {allowPkgInstalment
                    ? `Pay Once (${payOnceRatePct}%) or select an approved weekly (1–52w) or monthly (1–12m) plan up to 1 Year. Service charge applies once against the package price.`
                    : `This solar package is configured for Pay Once (${payOnceRatePct}% service charge) only.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowComparisonTable((p) => !p)}
                className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer shrink-0"
              >
                <span>{showComparisonTable ? 'Hide plan table' : 'Compare all plans'}</span>
                {showComparisonTable ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>
            </div>

            {/* Monthly Plan Cards */}
            {monthlyPlanList.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Monthly Instalment Plans (Up to {pricingConfig.maxApprovedMonths} {pricingConfig.maxApprovedMonths === 1 ? 'Month' : 'Months'})
                </p>
                <div className="relative">
                  <div
                    ref={monthlyScrollRef}
                    className="flex gap-2.5 overflow-x-auto pb-1.5 pr-8"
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
                          className={`min-w-[156px] sm:min-w-[168px] shrink-0 rounded-xl border p-3 text-left transition-all cursor-pointer flex flex-col justify-between ${
                            active
                              ? 'border-emerald-700 bg-emerald-50/75 dark:bg-emerald-950/40 ring-1 ring-emerald-700'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-emerald-500/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-xs text-slate-700 dark:text-slate-200 font-bold">
                              {plan.durationCount} {plan.durationCount === 1 ? 'Month' : 'Months'}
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
                            per month · Total {formatNgn(plan.totalPayableNgn)}
                          </p>
                          <span className="mt-2 inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300 font-mono-num">
                            Service charge: {plan.approvedServiceChargePercent}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => scrollRow(monthlyScrollRef)}
                    aria-label="Scroll monthly plans"
                    className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Weekly Plan Cards */}
            {weeklyPlanList.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Weekly Instalment Plans (Up to 1 Year / 52 Weeks)
                </p>
                <div className="relative">
                  <div
                    ref={weeklyScrollRef}
                    className="flex gap-2.5 overflow-x-auto pb-1.5 pr-8"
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
                          className={`min-w-[156px] sm:min-w-[168px] shrink-0 rounded-xl border p-3 text-left transition-all cursor-pointer flex flex-col justify-between ${
                            active
                              ? 'border-orange-600 bg-orange-50/75 dark:bg-orange-950/35 ring-1 ring-orange-600'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-orange-500/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-xs text-slate-700 dark:text-slate-200 font-bold">
                              {plan.durationCount} Weeks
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
                            per week · Total {formatNgn(plan.totalPayableNgn)}
                          </p>
                          <span className="mt-2 inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-700 dark:text-slate-300 font-mono-num">
                            Service charge: {plan.approvedServiceChargePercent}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={() => scrollRow(weeklyScrollRef)}
                    aria-label="Scroll weekly plans"
                    className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm items-center justify-center text-slate-600 dark:text-slate-200 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {monthlyPlanList.length === 0 && weeklyPlanList.length === 0 && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3 text-xs text-slate-600 dark:text-slate-300">
                All instalment durations are currently disabled by management. You can proceed with{' '}
                <strong>Pay Once ({payOnceRatePct}% service charge)</strong> below.
              </div>
            )}

            {/* Payment Plan & Service Charge Comparison Table */}
            {showComparisonTable && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[520px]">
                  <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Plan</th>
                      <th className="px-3 py-2 font-semibold">Rate</th>
                      <th className="px-3 py-2 font-semibold">Service Charge</th>
                      <th className="px-3 py-2 font-semibold">Total Repayment</th>
                      <th className="px-3 py-2 font-semibold">Per Instalment</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {comparisonRows.map((row) => (
                      <tr
                        key={row.key}
                        onClick={row.onPick}
                        className={`cursor-pointer ${
                          row.active
                            ? 'bg-emerald-50/70 dark:bg-emerald-950/35 font-semibold'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-3 py-2 text-slate-900 dark:text-white">{row.label}</td>
                        <td className="px-3 py-2 font-mono-num text-slate-600 dark:text-slate-300">
                          {row.pct}%
                        </td>
                        <td className="px-3 py-2 font-mono-num text-orange-700 dark:text-orange-400">
                          +{formatNgn(row.charge)}
                        </td>
                        <td className="px-3 py-2 font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatNgn(row.total)}
                        </td>
                        <td className="px-3 py-2 font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          {row.perPeriod}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Live Selected Plan Calculation + Checkout CTA */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Original Package Price</span>
                <span className="font-bold font-mono-num text-slate-900 dark:text-white">
                  {formatNgn(calculation.basePriceNgn)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600 dark:text-slate-300">Selected Plan</span>
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {paymentFrequency === 'full'
                    ? `Pay Once (${payOnceRatePct}% Service Charge)`
                    : paymentFrequency === 'weekly'
                      ? `${calculation.durationCount} Weeks (Weekly)`
                      : `${calculation.durationCount} Month${calculation.durationCount > 1 ? 's' : ''} (Monthly)`}
                </span>
              </div>
              <div className="flex justify-between text-orange-700 dark:text-orange-400">
                <span>
                  Approved Service Charge ({calculation.approvedServiceChargePercent}%
                  {paymentFrequency !== 'full' ? ' applied once' : ''})
                </span>
                <span className="font-semibold font-mono-num">
                  +{formatNgn(calculation.serviceChargeNgn)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm">
                <span className="font-bold text-slate-900 dark:text-white">Total Repayment</span>
                <span className="font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                  {formatNgn(calculation.totalPayableNgn)}
                </span>
              </div>
              {paymentFrequency !== 'full' && calculation.durationCount > 1 && (
                <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 space-y-1">
                  <div className="flex justify-between text-xs font-bold text-slate-900 dark:text-white">
                    <span>
                      Equal Instalment ({calculation.durationCount}{' '}
                      {paymentFrequency === 'weekly' ? 'Weeks' : 'Months'})
                    </span>
                    <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                      {formatNgn(calculation.periodInstalmentNgn)}/
                      {paymentFrequency === 'weekly' ? 'wk' : 'mo'}
                    </span>
                  </div>
                  {calculation.finalInstalmentNgn !== calculation.periodInstalmentNgn && (
                    <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Final period (rounding adjustment)</span>
                      <span className="font-mono-num font-semibold">
                        {formatNgn(calculation.finalInstalmentNgn)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <p className="text-[11px] text-slate-600 dark:text-slate-300 flex items-start gap-1.5 pt-1">
                <Lock className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0 mt-0.5" />
                <span>{STRICT_RELEASE_POLICY_COPY}</span>
              </p>

              <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={handleProceedSelected}
                  className="flex-1 py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>
                    {paymentFrequency === 'full'
                      ? `Proceed with Pay Once (${formatNgn(calculation.totalPayableNgn)})`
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
