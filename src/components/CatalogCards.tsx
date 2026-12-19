import React from 'react';
import { Heart } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import {
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  resolveApprovedServiceChargePercent,
  resolveEffectiveItemPricingConfig,
} from '../shared/instalmentPricing';
import { type Product, type ProductCategory, type SolarPackage } from '../types';
import { calculateInstalmentPlan, formatNgn, getEffectiveProductPrice } from '../utils/instalments';
import { DEFAULT_FEATURED_SECTION_IMAGES } from '../utils/seedData';
import { sanitizeCatalogImageUrl } from '../utils/sanitize';
import { ProductVisual } from './ProductVisual';

interface CategoryStripProps {
  selectedCategory: 'ALL' | ProductCategory;
  onSelectCategory: (cat: 'ALL' | ProductCategory) => void;
  onOpenPackages: () => void;
  headingLabel?: string;
  showAllCategoriesTile?: boolean;
  showPackagesTile?: boolean;
}

function CategorySectionImage({
  src,
  alt,
  shortLabel,
  isPackages,
  loadingSettings,
}: {
  src: string;
  alt: string;
  shortLabel: string;
  isPackages: boolean;
  loadingSettings: boolean;
}) {
  const [retryCount, setRetryCount] = React.useState(0);
  const [status, setStatus] = React.useState<'loading' | 'loaded' | 'error'>(() =>
    src ? 'loading' : 'loaded'
  );
  const imgRef = React.useRef<HTMLImageElement | null>(null);

  React.useEffect(() => {
    setRetryCount(0);
  }, [src]);

  const effectiveSrc = React.useMemo(() => {
    if (!src || retryCount <= 0 || !/^https?:\/\//i.test(src)) return src;
    try {
      const parsed = new URL(src);
      parsed.searchParams.set('retry', String(retryCount));
      return parsed.toString();
    } catch {
      return src;
    }
  }, [src, retryCount]);

  React.useLayoutEffect(() => {
    if (!effectiveSrc) {
      setStatus('loaded');
      return;
    }
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setStatus('loaded');
    } else {
      setStatus('loading');
    }
  }, [effectiveSrc]);

  if (loadingSettings) {
    return <div className="w-full h-full rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />;
  }

  if (effectiveSrc && status !== 'error') {
    return (
      <div className="relative w-full h-full flex items-center justify-center">
        {status === 'loading' && (
          <div className="absolute inset-0 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
        )}
        <img
          ref={imgRef}
          key={effectiveSrc}
          src={effectiveSrc}
          alt={alt}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={`relative z-10 w-full h-full object-contain group-hover:scale-105 transition-all duration-300 ${
            status === 'loaded' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  if (src && status === 'error') {
    return (
      <span
        role="button"
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          setStatus('loading');
          setRetryCount((r) => r + 1);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            setStatus('loading');
            setRetryCount((r) => r + 1);
          }
        }}
        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[10px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
      >
        Retry
      </span>
    );
  }

  return (
    <div
      className={`w-full h-full rounded-lg flex flex-col items-center justify-center px-2 text-center ${
        isPackages
          ? 'bg-orange-50/70 dark:bg-orange-950/30'
          : 'bg-emerald-50/50 dark:bg-emerald-950/25'
      }`}
    >
      <span className="text-[10px] font-black tracking-wider uppercase text-emerald-700 dark:text-emerald-400">
        OFFNOT
      </span>
      <span className="text-[10px] font-bold text-slate-700 dark:text-slate-200 line-clamp-1 mt-0.5">
        {shortLabel}
      </span>
    </div>
  );
}

export function FeaturedSectionsStrip({
  selectedCategory,
  onSelectCategory,
  onOpenPackages,
  headingLabel = 'Featured sections',
  showAllCategoriesTile = false,
  showPackagesTile = true,
}: CategoryStripProps) {
  const { featuredSectionImages, loadingSettings, loadingCategories, loadingProducts, categories } =
    useStore();

  if (!loadingCategories && !loadingProducts && categories.length === 0) {
    return null;
  }

  if (categories.length === 0) {
    return (
      <div className="flex items-center gap-2 overflow-hidden py-1" aria-hidden="true">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div
            key={`cat-skel-${idx}`}
            className="h-9 w-28 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse shrink-0"
          />
        ))}
      </div>
    );
  }

  const entries: {
    id: 'PACKAGES' | 'ALL' | ProductCategory;
    label: string;
    shortLabel: string;
    sectionKey: string;
  }[] = [
    ...(showAllCategoriesTile
      ? [
          {
            id: 'ALL' as const,
            label: 'All Products',
            shortLabel: 'All Products',
            sectionKey: 'Solar Packages',
          },
        ]
      : []),
    ...(showPackagesTile
      ? [
          {
            id: 'PACKAGES' as const,
            label: 'Solar Packages',
            shortLabel: 'Solar Packages',
            sectionKey: 'Solar Packages',
          },
        ]
      : []),
    ...categories.map((cat) => ({
      id: cat as ProductCategory,
      label: cat,
      shortLabel: cat
        .replace('Portable Power Stations', 'Power Stations')
        .replace('Surge Protection Devices', 'Surge Devices')
        .replace('Solar Accessories', 'Accessories'),
      sectionKey: cat,
    })),
  ];

  const hasAnySectionImage = entries.some((entry) =>
    Boolean(
      sanitizeCatalogImageUrl(
        featuredSectionImages[entry.sectionKey] ||
          DEFAULT_FEATURED_SECTION_IMAGES[entry.sectionKey],
        ''
      )
    )
  );

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-block px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-xs font-bold text-emerald-800 dark:text-emerald-300">
          {headingLabel}
        </span>
        {selectedCategory !== 'ALL' && (
          <button
            type="button"
            onClick={() => onSelectCategory('ALL')}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
          >
            Show all categories
          </button>
        )}
      </div>

      {hasAnySectionImage ? (
        <div className="flex md:grid md:grid-cols-5 2xl:grid-cols-10 gap-2.5 sm:gap-3 overflow-x-auto md:overflow-visible pb-1.5 md:pb-0 scrollbar-thin">
          {entries.map((entry) => {
            const isPackages = entry.id === 'PACKAGES';
            const isAllTile = entry.id === 'ALL';
            const active = !isPackages && selectedCategory === entry.id;
            const imgSrc = sanitizeCatalogImageUrl(
              featuredSectionImages[entry.sectionKey] ||
                DEFAULT_FEATURED_SECTION_IMAGES[entry.sectionKey],
              ''
            );
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  if (isPackages) {
                    onOpenPackages();
                  } else if (isAllTile) {
                    onSelectCategory('ALL');
                  } else {
                    onSelectCategory(active ? 'ALL' : (entry.id as ProductCategory));
                  }
                }}
                className={`shrink-0 w-[104px] md:w-auto rounded-xl border overflow-hidden flex flex-col transition-all cursor-pointer group ${
                  active
                    ? 'border-emerald-700 dark:border-emerald-400 shadow-xs'
                    : isPackages
                      ? 'border-orange-200 dark:border-orange-900/70 hover:border-orange-500'
                      : 'border-slate-200 dark:border-slate-800 hover:border-emerald-600/50'
                } bg-white dark:bg-slate-900`}
              >
                <div className="w-full aspect-square bg-white dark:bg-slate-900 p-2 sm:p-2.5 flex items-center justify-center overflow-hidden border-b border-slate-100 dark:border-slate-800">
                  <CategorySectionImage
                    src={imgSrc}
                    alt={entry.label}
                    shortLabel={entry.shortLabel}
                    isPackages={isPackages}
                    loadingSettings={loadingSettings}
                  />
                </div>
                <div
                  className={`w-full px-1.5 py-2 text-[10px] sm:text-[11px] font-bold text-center truncate ${
                    active
                      ? 'bg-emerald-700 text-white'
                      : isPackages
                        ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300'
                        : 'bg-slate-50 dark:bg-slate-950/70 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {entry.shortLabel}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 scrollbar-thin">
          {entries.map((entry) => {
            const isPackages = entry.id === 'PACKAGES';
            const isAllTile = entry.id === 'ALL';
            const active = !isPackages && selectedCategory === entry.id;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  if (isPackages) {
                    onOpenPackages();
                  } else if (isAllTile) {
                    onSelectCategory('ALL');
                  } else {
                    onSelectCategory(active ? 'ALL' : (entry.id as ProductCategory));
                  }
                }}
                className={`shrink-0 min-h-[38px] px-3.5 py-2 rounded-xl border text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'border-emerald-700 bg-emerald-700 text-white shadow-2xs'
                    : isPackages
                      ? 'border-orange-200 dark:border-orange-900/70 bg-orange-50/75 dark:bg-orange-950/35 text-orange-800 dark:text-orange-300 hover:border-orange-500'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:border-emerald-600/60 hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20'
                }`}
              >
                {entry.shortLabel}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ProductGridCardProps {
  product: Product;
  onSelect: (product: Product) => void;
  priority?: boolean;
}

export function ProductGridCard({ product, onSelect, priority = false }: ProductGridCardProps) {
  const { isInstaller } = useAuth();
  const { storeSettings } = useStore();
  const { isProductWishlisted, toggleWishlistProduct } = useCart();

  const displayPrice = getEffectiveProductPrice(product, isInstaller);
  const minInstalment = storeSettings.minProductInstalmentNgn ?? 100000;
  const eligible =
    product.allowInstalment !== false &&
    product.instalmentConfig?.allowInstalment !== false &&
    displayPrice >= minInstalment;
  const wishlisted = isProductWishlisted(product.id);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(product)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(product);
        }
      }}
      className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col hover:border-emerald-600/60 dark:hover:border-emerald-500/60 hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer text-left"
    >
      <div className="relative">
        <ProductVisual
          imageUrl={product.imageUrl}
          alt={product.name}
          category={product.category}
          priority={priority}
          className="w-full h-36 sm:h-48"
        />
        {product.stock <= 0 && (
          <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-slate-900/80 text-white text-[10px] font-bold">
            Out of Stock
          </span>
        )}
      </div>

      <div className="p-3 sm:p-4 flex-1 flex flex-col">
        <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white line-clamp-1">
          {product.name}
        </h3>
        <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">
          {product.specs || product.model}
        </p>

        <div className="mt-auto pt-2.5 flex items-center justify-between gap-1.5">
          <div className="min-w-0">
            <p className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white font-mono-num truncate">
              {displayPrice > 0 ? formatNgn(displayPrice) : 'Request Quote'}
            </p>
            <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
              {(() => {
                if (!eligible) return product.category;
                const itemCfg = resolveEffectiveItemPricingConfig(
                  storeSettings.instalmentPricingConfig,
                  product.instalmentConfig
                );
                const mList = getActiveMonthlyDurations(itemCfg);
                const wList = getActiveWeeklyDurations(itemCfg);
                const mMax = mList.length ? Math.max(...mList) : 0;
                const wMax = wList.length ? Math.max(...wList) : 0;
                if (mMax > 0 && wMax > 0) return `Up to ${wMax}w / ${mMax}m`;
                if (mMax > 0) return `Monthly up to ${mMax}m`;
                if (wMax > 0) return `Weekly up to ${wMax}w`;
                const payOncePct = resolveApprovedServiceChargePercent(itemCfg, 'full', 1).percent;
                return `Pay Once (${payOncePct}%)`;
              })()}
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleWishlistProduct(product.id);
            }}
            aria-label={wishlisted ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-950/50 transition-colors cursor-pointer shrink-0"
          >
            <Heart
              className={`w-4 h-4 sm:w-5 sm:h-5 transition-colors ${
                wishlisted
                  ? 'text-orange-600 dark:text-orange-400 fill-orange-600 dark:fill-orange-400'
                  : 'text-slate-400 dark:text-slate-500 hover:text-orange-600 dark:hover:text-orange-400'
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
}

interface PackageGridCardProps {
  pkg: SolarPackage;
  onSelect: (pkg: SolarPackage, initialDuration?: number) => void;
  priority?: boolean;
}

export function PackageGridCard({ pkg, onSelect, priority = false }: PackageGridCardProps) {
  const { storeSettings } = useStore();
  const { isPackageWishlisted, toggleWishlistPackage } = useCart();

  const pricingConfig = resolveEffectiveItemPricingConfig(
    storeSettings.instalmentPricingConfig,
    pkg.instalmentConfig,
    pkg.allowedDurations
  );
  const allowPkgInstalment = pkg.instalmentConfig?.allowInstalment !== false;
  const activeMonthly = allowPkgInstalment ? getActiveMonthlyDurations(pricingConfig) : [];
  const maxMonths = activeMonthly.length ? Math.max(...activeMonthly) : 0;

  const activeWeekly = allowPkgInstalment ? getActiveWeeklyDurations(pricingConfig) : [];
  const maxWeeks = activeWeekly.length ? Math.max(...activeWeekly) : 0;
  const pkgPayOncePct = resolveApprovedServiceChargePercent(pricingConfig, 'full', 1).percent;

  const monthlyCalc =
    maxMonths > 0
      ? calculateInstalmentPlan({
          basePriceNgn: pkg.priceNgn,
          paymentFrequency: 'monthly',
          durationCount: maxMonths,
          durationMonths: maxMonths,
          pricingConfig,
        })
      : null;

  const weeklyCalc =
    maxWeeks > 0
      ? calculateInstalmentPlan({
          basePriceNgn: pkg.priceNgn,
          paymentFrequency: 'weekly',
          durationCount: maxWeeks,
          durationMonths: Math.min(12, Math.max(1, Math.ceil(maxWeeks / 4.333))),
          pricingConfig,
        })
      : null;

  const defaultSelectDuration = maxMonths > 0 ? maxMonths : maxWeeks > 0 ? undefined : 0;
  const wishlisted = isPackageWishlisted(pkg.id);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(pkg, defaultSelectDuration)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(pkg, defaultSelectDuration);
        }
      }}
      className="group rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col hover:border-emerald-600/60 dark:hover:border-emerald-500/60 hover:shadow-md hover:-translate-y-0.5 transition-all cursor-pointer text-left"
    >
      <div className="relative">
        <ProductVisual
          imageUrl={pkg.imageUrl}
          alt={pkg.name}
          category="Solar Package"
          capacityLabel={pkg.capacityKva}
          priority={priority}
          className="w-full h-48 sm:h-56"
        />
        {(pkg.isSpecialCustomerPackage || pkg.assignedUserId) && (
          <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md bg-orange-600 text-white text-[10px] font-extrabold uppercase tracking-wide shadow-xs">
            Special Package For You
          </span>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleWishlistPackage(pkg.id);
          }}
          aria-label={wishlisted ? `Remove ${pkg.name} from wishlist` : `Save ${pkg.name} to wishlist`}
          className="absolute top-2.5 right-2.5 min-h-[40px] min-w-[40px] rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-xs border border-slate-200 dark:border-slate-700 flex items-center justify-center shadow-xs cursor-pointer"
        >
          <Heart
            className={`w-4 h-4 transition-colors ${
              wishlisted
                ? 'text-orange-600 dark:text-orange-400 fill-orange-600 dark:fill-orange-400'
                : 'text-slate-500 dark:text-slate-400 hover:text-orange-600'
            }`}
          />
        </button>
      </div>

      <div className="p-4 sm:p-5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-1">
          <span className="font-bold text-emerald-700 dark:text-emerald-400">
            {pkg.capacityKva} System
          </span>
          <span>
            {maxMonths > 0 && maxWeeks > 0
              ? `Up to ${maxMonths}m / ${maxWeeks}w`
              : maxMonths > 0
                ? `Up to ${maxMonths}m`
                : maxWeeks > 0
                  ? `Up to ${maxWeeks}w`
                  : `Pay Once (${pkgPayOncePct}%)`}
          </span>
        </div>

        <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white line-clamp-1 mb-1">
          {pkg.name}
        </h3>

        <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-1 mb-3">
          {pkg.inverterCapacity} · {pkg.batteryCapacity} · {pkg.panelQuantity} × {pkg.panelWattage}
        </p>

        {pkg.loadCapacity && (
          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-900 px-3 py-2 text-xs text-emerald-950 dark:text-emerald-200 mb-3">
            <span className="font-bold text-emerald-800 dark:text-emerald-300">Can carry: </span>
            <span className="line-clamp-2">{pkg.loadCapacity}</span>
          </div>
        )}

        <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">Full Pay</span>
            <span className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white font-mono-num">
              {formatNgn(pkg.priceNgn)}
            </span>
          </div>
          <p className="text-[11px] font-semibold text-orange-700 dark:text-orange-400 font-mono-num mt-0.5 mb-3">
            {weeklyCalc && monthlyCalc
              ? `From ${formatNgn(weeklyCalc.periodInstalmentNgn)}/wk · ${formatNgn(monthlyCalc.periodInstalmentNgn)}/mo`
              : weeklyCalc
                ? `From ${formatNgn(weeklyCalc.periodInstalmentNgn)}/wk`
                : monthlyCalc
                  ? `From ${formatNgn(monthlyCalc.periodInstalmentNgn)}/mo`
                  : `Pay Once (${pkgPayOncePct}% Service Charge)`}
          </p>

          <div className="grid grid-cols-2 gap-2">
            <span className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-center text-xs font-bold text-slate-800 dark:text-slate-200 group-hover:bg-slate-50 dark:group-hover:bg-slate-800">
              Select Plan
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(pkg, 0);
              }}
              className="py-2 px-3 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              Buy Once
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
