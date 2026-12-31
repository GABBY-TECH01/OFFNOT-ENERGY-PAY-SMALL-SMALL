import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Heart,
  Info,
  Share2,
  ShoppingCart,
} from 'lucide-react';
import { InstalmentPlanSelector } from '../components/InstalmentPlanSelector';
import { BranchAndPaymentSecurityStrip } from '../components/TrustNotices';
import { normalizeGalleryImageList } from '../utils/sanitize';
import { GalleryThumbnail, ProductVisual } from '../components/ProductVisual';
import { useAuth } from '../context/AuthContext';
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
import type { PageRoute, PaymentFrequency, Product } from '../types';
import {
  calculateInstalmentPlan,
  formatNgn,
  getEffectiveProductPrice,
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
  const allowItemInstalment =
    product.allowInstalment !== false && product.instalmentConfig?.allowInstalment !== false;
  const eligible = allowItemInstalment && unitPrice >= minInstalmentNgn;
  const pricingConfig = useMemo(
    () =>
      resolveEffectiveItemPricingConfig(
        storeSettings.instalmentPricingConfig,
        product.instalmentConfig
      ),
    [storeSettings.instalmentPricingConfig, product.instalmentConfig]
  );
  const payOnceRatePct = resolveApprovedServiceChargePercent(pricingConfig, 'full', 1).percent;
  const payOncePlan = useMemo(
    () =>
      computeAuthoritativeInstalmentPricing({
        originalPriceNgn: unitPrice,
        paymentFrequency: 'full',
        durationCount: 1,
        pricingConfig,
      }),
    [unitPrice, pricingConfig]
  );

  const activeMonthlyDurations = useMemo(
    () => getActiveMonthlyDurations(pricingConfig),
    [pricingConfig]
  );
  const activeWeeklyDurations = useMemo(
    () => getActiveWeeklyDurations(pricingConfig),
    [pricingConfig]
  );

  const defaultMonthly = activeMonthlyDurations.includes(3)
    ? 3
    : activeMonthlyDurations[activeMonthlyDurations.length - 1] || 1;

  const [selectedFreq, setSelectedFreq] = useState<PaymentFrequency>(() =>
    !eligible
      ? 'full'
      : activeMonthlyDurations.length > 0
        ? 'monthly'
        : activeWeeklyDurations.length > 0
          ? 'weekly'
          : 'full'
  );
  const [selectedCount, setSelectedCount] = useState<number>(() =>
    !eligible
      ? 1
      : activeMonthlyDurations.length > 0
        ? defaultMonthly
        : activeWeeklyDurations.length > 0
          ? activeWeeklyDurations[0]
          : 1
  );

  useEffect(() => {
    if (!eligible) {
      if (selectedFreq !== 'full') setSelectedFreq('full');
      if (selectedCount !== 1) setSelectedCount(1);
      return;
    }
    if (selectedFreq === 'monthly') {
      if (activeMonthlyDurations.length === 0) {
        if (activeWeeklyDurations.length > 0) {
          setSelectedFreq('weekly');
          setSelectedCount(activeWeeklyDurations[0]);
        } else {
          setSelectedFreq('full');
          setSelectedCount(1);
        }
      } else if (!activeMonthlyDurations.includes(selectedCount)) {
        setSelectedCount(defaultMonthly);
      }
    } else if (selectedFreq === 'weekly') {
      if (activeWeeklyDurations.length === 0) {
        if (activeMonthlyDurations.length > 0) {
          setSelectedFreq('monthly');
          setSelectedCount(defaultMonthly);
        } else {
          setSelectedFreq('full');
          setSelectedCount(1);
        }
      } else if (!activeWeeklyDurations.includes(selectedCount)) {
        setSelectedCount(activeWeeklyDurations[0]);
      }
    }
  }, [
    eligible,
    selectedFreq,
    selectedCount,
    activeMonthlyDurations,
    activeWeeklyDurations,
    defaultMonthly,
  ]);

  const [shareNote, setShareNote] = useState('');

  const wishlisted = isProductWishlisted(product.id);

  const monthlyPlans = useMemo(() => {
    return activeMonthlyDurations.map((m) =>
      calculateInstalmentPlan({
        basePriceNgn: unitPrice,
        durationMonths: m,
        paymentFrequency: 'monthly',
        durationCount: m,
        pricingConfig,
      })
    );
  }, [unitPrice, pricingConfig, activeMonthlyDurations]);

  const weeklyPlans = useMemo(() => {
    return activeWeeklyDurations.map((w) =>
      calculateInstalmentPlan({
        basePriceNgn: unitPrice,
        durationMonths: Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(w / 4.333))),
        paymentFrequency: 'weekly',
        durationCount: w,
        pricingConfig,
      })
    );
  }, [unitPrice, pricingConfig, activeWeeklyDurations]);

  const activeCalculation = useMemo(() => {
    const freq: PaymentFrequency = eligible ? selectedFreq : 'full';
    const validCount =
      freq === 'weekly'
        ? activeWeeklyDurations.includes(selectedCount)
          ? selectedCount
          : activeWeeklyDurations[0] || 4
        : freq === 'monthly'
          ? activeMonthlyDurations.includes(selectedCount)
            ? selectedCount
            : defaultMonthly
          : 1;
    return calculateInstalmentPlan({
      basePriceNgn: unitPrice,
      durationMonths:
        freq === 'weekly'
          ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Math.ceil(validCount / 4.333)))
          : freq === 'full'
            ? 1
            : validCount,
      paymentFrequency: freq,
      durationCount: validCount,
      pricingConfig,
    });
  }, [
    eligible,
    selectedFreq,
    selectedCount,
    unitPrice,
    pricingConfig,
    activeWeeklyDurations,
    activeMonthlyDurations,
    defaultMonthly,
  ]);

  const comparisonRows = useMemo(() => {
    const payOnce = computeAuthoritativeInstalmentPricing({
      originalPriceNgn: unitPrice,
      paymentFrequency: 'full',
      durationCount: 1,
      pricingConfig,
    });
    const mRows = monthlyPlans.map((p) => ({
      key: `m-${p.durationCount}`,
      label: `${p.durationCount} ${p.durationCount === 1 ? 'Month' : 'Months'}`,
      pct: p.approvedServiceChargePercent,
      charge: p.serviceChargeNgn,
      total: p.totalPayableNgn,
      perPeriod: `${formatNgn(p.periodInstalmentNgn)}/mo`,
      active: selectedFreq === 'monthly' && selectedCount === p.durationCount,
      onPick: () => {
        setSelectedFreq('monthly');
        setSelectedCount(p.durationCount);
      },
    }));
    const wRows = weeklyPlans.map((p) => ({
      key: `w-${p.durationCount}`,
      label: `${p.durationCount} Weeks`,
      pct: p.approvedServiceChargePercent,
      charge: p.serviceChargeNgn,
      total: p.totalPayableNgn,
      perPeriod: `${formatNgn(p.periodInstalmentNgn)}/wk`,
      active: selectedFreq === 'weekly' && selectedCount === p.durationCount,
      onPick: () => {
        setSelectedFreq('weekly');
        setSelectedCount(p.durationCount);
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
        active: selectedFreq === 'full',
        onPick: () => {
          setSelectedFreq('full');
          setSelectedCount(1);
        },
      },
      ...mRows,
      ...wRows,
    ];
  }, [unitPrice, pricingConfig, monthlyPlans, weeklyPlans, selectedFreq, selectedCount]);

  const handleBuyOnce = () => {
    addToCart(product, 1, false);
    setCartPaymentFrequency('full');
    setCartDurationCount(1);
    setDrawerOpen(false);
    setCheckoutMode('cart');
    onNavigate('checkout');
  };

  const handleProceedSelectedPlan = () => {
    const freq = eligible ? selectedFreq : 'full';
    addToCart(product, 1, false);
    setCartPaymentFrequency(freq);
    setCartDurationCount(freq === 'full' ? 1 : activeCalculation.durationCount);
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

  const specRows = [
    { label: 'Product Name', value: product.name },
    { label: 'Model Number', value: product.model },
    { label: 'Category', value: product.category },
    { label: 'Availability', value: product.stock > 0 ? `${product.stock} in stock` : 'Out of stock' },
    { label: 'Specifications', value: product.specs },
    ...(product.warranty ? [{ label: 'Warranty', value: product.warranty }] : []),
    {
      label: 'Fulfilment & Installation',
      value: product.requiresInstallation
        ? 'Eligible for Branch Pickup, Delivery, or Professional Installation (after 100% payment)'
        : 'Branch Pickup (Dugbe / Dalute) or Delivery Only — No Installation Required',
    },
    {
      label: 'Delivery & Release Policy',
      value: STRICT_RELEASE_POLICY_COPY,
    },
  ];

  const galleryImages = useMemo(
    () => normalizeGalleryImageList(product.imageUrl, product.galleryImages),
    [product.imageUrl, product.galleryImages]
  );
  const [activeImageIdx, setActiveImageIdx] = useState(0);

  useEffect(() => {
    setActiveImageIdx(0);
  }, [product.id, galleryImages.length]);

  const currentGalleryImage = galleryImages[activeImageIdx] || galleryImages[0] || '';
  const totalImages = galleryImages.length;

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
        {/* Left Column: Product Showcase Image Gallery Card */}
        <div className="lg:col-span-5 lg:sticky lg:top-32 space-y-4">
          <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-2xs">
            <ProductVisual
              imageUrl={currentGalleryImage}
              alt={`${product.name}${totalImages > 1 ? ` (Photo ${activeImageIdx + 1})` : ''}`}
              category={product.category}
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
                  aria-label="Previous product image"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white shadow-sm flex items-center justify-center hover:bg-white cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveImageIdx((prev) => (prev + 1) % totalImages)}
                  aria-label="Next product image"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-white shadow-sm flex items-center justify-center hover:bg-white cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </>
            )}
            <span className="absolute bottom-3 right-3 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[11px] font-bold font-mono-num">
              {totalImages > 0 ? `${activeImageIdx + 1}/${totalImages}` : '0/0'}
            </span>
          </div>

          {totalImages > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {galleryImages.map((imgUrl, idx) => (
                <GalleryThumbnail
                  key={`${product.id}-thumb-${idx}`}
                  imageUrl={imgUrl}
                  alt={`View photo ${idx + 1} of ${totalImages}`}
                  active={idx === activeImageIdx}
                  onSelect={() => setActiveImageIdx(idx)}
                />
              ))}
            </div>
          )}

          {/* No Card/BVN Stored & Physical Ibadan Branches Proof */}
          <BranchAndPaymentSecurityStrip
            compact
            supportPhone={storeSettings.supportPhone || '07047053453'}
            className="hidden lg:block"
          />
        </div>

        {/* Right Column: Overview + Plan Setup + More Description */}
        <div className="lg:col-span-7 space-y-4 sm:space-y-5 min-w-0">
          {/* Card 1: Product Overview */}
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
                  {unitPrice > 0 ? formatNgn(unitPrice) : 'Request Quote'}
                </span>
                {isInstaller && (
                  <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                    Installer / Dealer Price ({payOnceRatePct}% fee on Pay Once)
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={product.stock <= 0 || unitPrice <= 0}
                onClick={handleBuyOnce}
                className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {payOnceRatePct === 0
                  ? 'Pay Once (0% Service Charge)'
                  : `Pay Once (${payOnceRatePct}% Service Charge)`}
              </button>
            </div>
          </section>

          {/* Card 2: CDCare-Style Payment Plan Selector */}
          <InstalmentPlanSelector
            itemKind="product"
            eligible={eligible}
            ineligibleMessage={`This item is set for Pay Once (${payOnceRatePct}% service charge). Combine eligible items totaling ${formatNgn(minInstalmentNgn)}+ in Cart to unlock instalments.`}
            onAddToCart={() => addToCart(product, 1, true)}
            onBuyOnce={handleBuyOnce}
            disabled={product.stock <= 0 || unitPrice <= 0}
            payOnceRatePct={payOnceRatePct}
            payOnceTotalNgn={payOncePlan.totalPayableNgn}
            selectedFreq={selectedFreq}
            selectedCount={selectedCount}
            onSelectFreq={setSelectedFreq}
            onSelectDuration={(freq, count) => {
              setSelectedFreq(freq);
              setSelectedCount(count);
            }}
            monthlyPlans={monthlyPlans}
            weeklyPlans={weeklyPlans}
            activeCalculation={activeCalculation}
            comparisonRows={comparisonRows}
            onProceed={handleProceedSelectedPlan}
            primaryCtaVerb="Start"
          />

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

          {/* Mobile No Card/BVN Stored & Physical Ibadan Branches Proof */}
          <BranchAndPaymentSecurityStrip
            compact
            supportPhone={storeSettings.supportPhone || '07047053453'}
            className="lg:hidden"
          />
        </div>
      </div>
    </div>
  );
}
