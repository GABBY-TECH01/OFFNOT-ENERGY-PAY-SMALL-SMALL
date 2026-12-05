import React, { useMemo, useRef, useState } from 'react';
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
  ShoppingCart,
} from 'lucide-react';
import { ProductVisual } from '../components/ProductVisual';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import type { PageRoute, PaymentFrequency, Product } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
  getEffectiveProductPrice,
  MONTHLY_PRESET_DURATIONS,
  resolveInitialDepositPercent,
  WEEKLY_PRESET_DURATIONS,
} from '../utils/instalments';

interface ProductDetailPageProps {
  product: Product;
  onNavigate: (route: PageRoute, section?: string) => void;
  onBack: () => void;
}

export function ProductDetailPage({ product, onNavigate, onBack }: ProductDetailPageProps) {
  const { isInstaller } = useAuth();
  const { storeSettings } = useStore();
  const {
    addToCart,
    setCheckoutMode,
    setDrawerOpen,
    setCartPaymentFrequency,
    setCartDurationCount,
    isProductWishlisted,
    toggleWishlistProduct,
  } = useCart();

  const unitPrice = getEffectiveProductPrice(product, isInstaller);
  const minInstalmentNgn = storeSettings.minProductInstalmentNgn ?? 100000;
  const eligible = product.allowInstalment !== false && unitPrice >= minInstalmentNgn;
  const monthlyRate = product.monthlyMarkupPercent ?? storeSettings.monthlyMarkupPercent ?? 2.0;
  const weeklyRate = product.weeklyMarkupPercent ?? storeSettings.weeklyMarkupPercent ?? 0.5;
  const depositPct = resolveInitialDepositPercent(undefined, storeSettings.defaultInitialDepositPercent);
  const adminChargePct = storeSettings.defaultAdminChargePercent ?? 0;

  const [selectedFreq, setSelectedFreq] = useState<PaymentFrequency>(eligible ? 'monthly' : 'full');
  const [selectedCount, setSelectedCount] = useState<number>(eligible ? 3 : 1);
  const [expandedPlans, setExpandedPlans] = useState(false);
  const [showSchedule, setShowSchedule] = useState(false);
  const [shareNote, setShareNote] = useState('');

  const monthlyScrollRef = useRef<HTMLDivElement | null>(null);
  const weeklyScrollRef = useRef<HTMLDivElement | null>(null);

  const wishlisted = isProductWishlisted(product.id);

  const monthlyPlans = useMemo(() => {
    const monthsList = expandedPlans
      ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
      : MONTHLY_PRESET_DURATIONS;
    return monthsList.map((m) =>
      calculateInstalmentPlan({
        basePriceNgn: unitPrice,
        durationMonths: m,
        paymentFrequency: 'monthly',
        durationCount: m,
        monthlyMarkupPercent: monthlyRate,
        weeklyMarkupPercent: weeklyRate,
        initialDepositPercent: depositPct,
        adminChargePercent: adminChargePct,
      })
    );
  }, [unitPrice, monthlyRate, weeklyRate, depositPct, adminChargePct, expandedPlans]);

  const weeklyPlans = useMemo(() => {
    const weeksList = expandedPlans
      ? [2, 4, 6, 8, 10, 12, 16, 20, 24, 30, 36, 44, 52]
      : WEEKLY_PRESET_DURATIONS;
    return weeksList.map((w) =>
      calculateInstalmentPlan({
        basePriceNgn: unitPrice,
        durationMonths: Math.min(12, Math.max(1, Math.ceil(w / 4.333))),
        paymentFrequency: 'weekly',
        durationCount: w,
        monthlyMarkupPercent: monthlyRate,
        weeklyMarkupPercent: weeklyRate,
        initialDepositPercent: depositPct,
        adminChargePercent: adminChargePct,
      })
    );
  }, [unitPrice, monthlyRate, weeklyRate, depositPct, adminChargePct, expandedPlans]);

  const activeCalculation = useMemo(() => {
    const freq: PaymentFrequency = eligible ? selectedFreq : 'full';
    return calculateInstalmentPlan({
      basePriceNgn: unitPrice,
      durationMonths:
        freq === 'weekly'
          ? Math.min(12, Math.max(1, Math.ceil(selectedCount / 4.333)))
          : freq === 'full'
            ? 1
            : selectedCount,
      paymentFrequency: freq,
      durationCount: freq === 'full' ? 1 : selectedCount,
      monthlyMarkupPercent: monthlyRate,
      weeklyMarkupPercent: weeklyRate,
      initialDepositPercent: depositPct,
      adminChargePercent: adminChargePct,
    });
  }, [eligible, selectedFreq, selectedCount, unitPrice, monthlyRate, weeklyRate, depositPct, adminChargePct]);

  const handleBuyOnce = () => {
    addToCart(product, 1, false);
    setCartPaymentFrequency('full');
    setCartDurationCount(3);
    setDrawerOpen(false);
    setCheckoutMode('cart');
    onNavigate('checkout');
  };

  const handleProceedSelectedPlan = () => {
    const freq = eligible ? selectedFreq : 'full';
    addToCart(product, 1, false);
    setCartPaymentFrequency(freq);
    setCartDurationCount(freq === 'full' ? 3 : selectedCount);
    setDrawerOpen(false);
    setCheckoutMode('cart');
    onNavigate('checkout');
  };

  const handleShare = async () => {
    const text = `${product.name} (${product.model}) — ${formatNgn(unitPrice)} on OFFNOT ENERGY`;
    try {
      if (navigator.share) {
        await navigator.share({ title: product.name, text, url: window.location.href });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${text} · ${window.location.href}`);
      }
      setShareNote('Product details copied to clipboard.');
      setTimeout(() => setShareNote(''), 2500);
    } catch {
      // user dismissed share sheet
    }
  };

  const scrollRow = (ref: React.RefObject<HTMLDivElement | null>) => {
    if (ref.current) {
      ref.current.scrollBy({ left: 220, behavior: 'smooth' });
    }
  };

  const specRows = [
    { label: 'Product Name', value: product.name },
    { label: 'Model Number', value: product.model },
    { label: 'Category', value: product.category },
    { label: 'Availability', value: product.stock > 0 ? `${product.stock} in stock` : 'Out of stock' },
    { label: 'Specifications', value: product.specs },
    ...(product.warranty ? [{ label: 'Warranty', value: product.warranty }] : []),
    {
      label: 'Delivery & Release Policy',
      value: 'Strict Pay-Before-Delivery: Dispatched strictly after 100% payment verification.',
    },
  ];

  return (
    <div className="bg-slate-50/70 dark:bg-slate-950 min-h-screen pb-14">
      {/* Top Back Navigation Bar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 sticky top-14 sm:top-16 z-30">
        <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-12 sm:h-14 flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] min-w-[40px] -ml-2 px-2 rounded-lg inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label="Go back"
          >
            <ArrowLeft className="w-5 h-5" />
            <span className="hidden sm:inline text-xs font-bold">Back</span>
          </button>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
            {product.name}
          </h1>
        </div>
      </div>

      <div className="w-full max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-start">
        {/* Left Column: Product Showcase Image Card */}
        <div className="lg:col-span-5 lg:sticky lg:top-32 space-y-4">
          <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xs">
            <ProductVisual
              imageUrl={product.imageUrl}
              alt={product.name}
              category={product.category}
              priority
              className="w-full h-64 sm:h-80 lg:h-[420px]"
            />
            <span className="absolute bottom-3 right-3 px-2.5 py-0.5 rounded-full bg-slate-900/75 text-white text-[11px] font-bold font-mono-num">
              1/1
            </span>
          </div>

          {/* Policy Summary Strip on Desktop */}
          <div className="hidden lg:flex rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35 p-4 items-start gap-3 text-xs text-emerald-950 dark:text-emerald-200">
            <Lock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Strict OFFNOT ENERGY Policy:</strong> Full payment unlocks immediate dispatch.
              On weekly/monthly plans, delivery begins strictly after 100% balance completion.
            </p>
          </div>
        </div>

        {/* Right Column: Overview + Plan Setup + More Description */}
        <div className="lg:col-span-7 space-y-4 sm:space-y-5 min-w-0">
          {/* Card 1: Product Overview (matches Screenshot 1) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                  OFFNOT ENERGY · <span className="text-slate-600 dark:text-slate-300">{product.category}</span>
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={product.stock <= 0 || unitPrice <= 0}
                  onClick={() => addToCart(product, 1, true)}
                  aria-label="Add to Cart"
                  title="Add to Cart"
                  className="w-10 h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-orange-600 dark:text-orange-400 hover:bg-orange-50 dark:hover:bg-orange-950/50 flex items-center justify-center disabled:opacity-40 cursor-pointer"
                >
                  <ShoppingCart className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => toggleWishlistProduct(product.id)}
                  aria-label={wishlisted ? 'Remove from Wishlist' : 'Save to Wishlist'}
                  title={wishlisted ? 'Saved in Wishlist' : 'Save to Wishlist'}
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
                  aria-label="Share product"
                  title="Share"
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
                {product.name}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-num mt-0.5">
                Model: {product.model} ·{' '}
                <span
                  className={
                    product.stock > 0
                      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      : 'text-red-600 dark:text-red-400 font-semibold'
                  }
                >
                  {product.stock > 0 ? `${product.stock} in stock` : 'Out of stock'}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <div>
                <span className="text-2xl sm:text-3xl font-extrabold text-orange-600 dark:text-orange-400 font-mono-num">
                  {unitPrice > 0 ? formatNgn(unitPrice) : 'Price in Admin'}
                </span>
                {isInstaller && (
                  <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                    Installer / Dealer Price (₦0 fee on full pay)
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={product.stock <= 0 || unitPrice <= 0}
                onClick={handleBuyOnce}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                Buy Now, Once!
              </button>
            </div>
          </section>

          {/* Card 2: Plan Setup (2-row Monthly + Weekly selectable cards, Expanded View toggle) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  Plan setup
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {eligible
                    ? `Weekly or monthly plans up to 1 year · +${monthlyRate}%/mo or +${weeklyRate}%/wk`
                    : `Full Payment item (Combine items totaling ${formatNgn(minInstalmentNgn)}+ in Cart for instalments)`}
                </p>
              </div>

              {eligible && (
                <button
                  type="button"
                  onClick={() => setExpandedPlans((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer shrink-0"
                >
                  <span>{expandedPlans ? 'Compact view' : 'Expanded view'}</span>
                  {expandedPlans ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            {eligible ? (
              <>
                {/* Monthly Row */}
                <div className="relative">
                  <div
                    ref={monthlyScrollRef}
                    className={
                      expandedPlans
                        ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5'
                        : 'flex gap-2.5 overflow-x-auto pb-1.5 pr-8'
                    }
                  >
                    {monthlyPlans.map((plan) => {
                      const active =
                        selectedFreq === 'monthly' && selectedCount === plan.durationCount;
                      return (
                        <button
                          key={`m-${plan.durationCount}`}
                          type="button"
                          onClick={() => {
                            setSelectedFreq('monthly');
                            setSelectedCount(plan.durationCount);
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
                            Delivered after 100% pay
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

                {/* Weekly Row */}
                <div className="relative">
                  <div
                    ref={weeklyScrollRef}
                    className={
                      expandedPlans
                        ? 'grid grid-cols-2 sm:grid-cols-4 gap-2.5'
                        : 'flex gap-2.5 overflow-x-auto pb-1.5 pr-8'
                    }
                  >
                    {weeklyPlans.map((plan) => {
                      const active =
                        selectedFreq === 'weekly' && selectedCount === plan.durationCount;
                      return (
                        <button
                          key={`w-${plan.durationCount}`}
                          type="button"
                          onClick={() => {
                            setSelectedFreq('weekly');
                            setSelectedCount(plan.durationCount);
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
                            Delivered after 100% pay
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

                {/* Selected Plan Summary & Proceed CTA */}
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600 dark:text-slate-300">Listed Full Price</span>
                    <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                      {formatNgn(activeCalculation.basePriceNgn)}
                    </span>
                  </div>
                  <div className="flex justify-between text-orange-700 dark:text-orange-400">
                    <span>
                      Progressive Plan Fee ({selectedCount}{' '}
                      {selectedFreq === 'weekly' ? 'Weeks' : selectedCount === 1 ? 'Month' : 'Months'})
                    </span>
                    <span className="font-mono-num font-semibold">
                      +{formatNgn(activeCalculation.instalmentSurchargeNgn)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700 text-sm">
                    <span className="font-bold text-slate-900 dark:text-white">Total Payable</span>
                    <span className="font-mono-num font-extrabold text-emerald-800 dark:text-emerald-400">
                      {formatNgn(activeCalculation.totalPayableNgn)}
                    </span>
                  </div>
                  {selectedFreq !== 'full' && activeCalculation.durationCount > 1 && (
                    <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5 space-y-1">
                      <div className="flex justify-between text-xs font-bold text-slate-900 dark:text-white">
                        <span>
                          {selectedFreq === 'weekly' ? 'Week 1' : 'Month 1'} Deposit
                          {activeCalculation.initialDepositPercent > 0
                            ? ` (${activeCalculation.initialDepositPercent}%)`
                            : ''}
                        </span>
                        <span className="font-mono-num text-emerald-700 dark:text-emerald-400">
                          {formatNgn(activeCalculation.initialDepositNgn)}
                        </span>
                      </div>
                      <div className="flex justify-between text-[11px] text-slate-600 dark:text-slate-300">
                        <span>
                          Remaining {activeCalculation.durationCount - 1}{' '}
                          {selectedFreq === 'weekly' ? 'weeks' : 'months'}
                        </span>
                        <span className="font-mono-num font-semibold">
                          {formatNgn(activeCalculation.periodInstalmentNgn)}/
                          {selectedFreq === 'weekly' ? 'wk' : 'mo'}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
                    <button
                      type="button"
                      disabled={product.stock <= 0 || unitPrice <= 0}
                      onClick={handleProceedSelectedPlan}
                      className="flex-1 py-3 px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <span>
                        Proceed with {selectedCount}-
                        {selectedFreq === 'weekly' ? 'Week' : 'Month'} Plan (1st Pay{' '}
                        {formatNgn(activeCalculation.initialDepositNgn)})
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSchedule((s) => !s)}
                      className="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-white dark:hover:bg-slate-900 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      {showSchedule ? 'Hide Schedule' : 'View Schedule'}
                    </button>
                  </div>

                  {showSchedule && (
                    <div className="mt-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 max-h-52 overflow-y-auto">
                      {activeCalculation.schedule.map((item) => (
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
              </>
            ) : (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2">
                <p>
                  This product is currently set for <strong>Outright Full Payment</strong> (₦0 extra
                  fee). Add to cart alongside other solar products totaling{' '}
                  <strong>{formatNgn(minInstalmentNgn)}+</strong> to unlock weekly/monthly
                  instalments at checkout.
                </p>
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={product.stock <= 0 || unitPrice <= 0}
                    onClick={() => addToCart(product, 1, true)}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer"
                  >
                    Add to Cart
                  </button>
                  <button
                    type="button"
                    disabled={product.stock <= 0 || unitPrice <= 0}
                    onClick={handleBuyOnce}
                    className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                  >
                    Buy Now ({formatNgn(unitPrice)})
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Card 3: More Description (matches Screenshot 5) */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 shadow-2xs">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
              More description
            </h3>

            {product.description && (
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {product.description}
              </p>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs sm:text-sm border-t border-slate-100 dark:border-slate-800">
              {specRows.map((row) => (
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
              onClick={() => onNavigate('policies', 'returns')}
              className="inline-flex items-center gap-2 text-xs font-semibold text-orange-700 dark:text-orange-400 hover:underline pt-1 cursor-pointer"
            >
              <Info className="w-4 h-4 shrink-0" />
              <span>Click to read about delivery, after-sales warranty &amp; refunds.</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
