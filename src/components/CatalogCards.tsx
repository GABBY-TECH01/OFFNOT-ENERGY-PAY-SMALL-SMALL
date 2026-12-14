import React from 'react';
import {
  BatteryCharging,
  Cable,
  Cpu,
  Heart,
  Package,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import {
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  resolveEffectiveItemPricingConfig,
} from '../shared/instalmentPricing';
import { PRODUCT_CATEGORIES, type Product, type ProductCategory, type SolarPackage } from '../types';
import { calculateInstalmentPlan, formatNgn, getEffectiveProductPrice } from '../utils/instalments';
import { DEFAULT_FEATURED_SECTION_IMAGES } from '../utils/seedData';
import { sanitizeCatalogImageUrl } from '../utils/sanitize';
import { ProductVisual } from './ProductVisual';

function getCategoryTileIcon(sectionKey: string) {
  switch (sectionKey) {
    case 'Hybrid Inverters':
      return Cpu;
    case 'Lithium Batteries':
    case 'Tubular Batteries':
      return BatteryCharging;
    case 'Solar Generators':
    case 'Portable Power Stations':
      return Zap;
    case 'Solar Cables':
      return Cable;
    case 'Surge Protection Devices':
      return ShieldCheck;
    case 'Solar Accessories':
      return Package;
    default:
      return Sun;
  }
}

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
  FallbackIcon,
  isPackages,
  loadingSettings,
}: {
  src: string;
  alt: string;
  FallbackIcon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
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
      className={`w-12 h-12 rounded-xl flex items-center justify-center ${
        isPackages
          ? 'bg-orange-50 dark:bg-orange-950/40 text-orange-600 dark:text-orange-400'
          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
      } group-hover:scale-105 transition-transform duration-300`}
    >
      <FallbackIcon className="w-6 h-6" strokeWidth={1.75} />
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
  const { featuredSectionImages, loadingSettings, categories } = useStore();
  const categoryList = categories.length > 0 ? categories : [...PRODUCT_CATEGORIES];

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
            shortLabel: 'Packages',
            sectionKey: 'Solar Packages',
          },
        ]
      : []),
    ...categoryList.map((cat) => ({
      id: cat as ProductCategory,
      label: cat,
      shortLabel: cat
        .replace('Portable Power Stations', 'Power Stations')
        .replace('Surge Protection Devices', 'Surge Devices')
        .replace('Solar Accessories', 'Accessories'),
      sectionKey: cat,
    })),
  ];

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
          const SectionIcon = getCategoryTileIcon(entry.sectionKey);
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
                  FallbackIcon={SectionIcon}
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
              {eligible ? 'Weekly / Monthly up to 1 yr' : product.category}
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
  const activeMonthly = getActiveMonthlyDurations(pricingConfig);
  const maxMonths = activeMonthly.length ? Math.max(...activeMonthly) : 1;

  const activeWeekly = getActiveWeeklyDurations(pricingConfig);
  const maxWeeks = activeWeekly.length ? Math.max(...activeWeekly) : Math.min(52, maxMonths * 4);

  const monthlyCalc = calculateInstalmentPlan({
    basePriceNgn: pkg.priceNgn,
    paymentFrequency: 'monthly',
    durationCount: maxMonths,
    durationMonths: maxMonths,
    pricingConfig,
  });

  const weeklyCalc = calculateInstalmentPlan({
    basePriceNgn: pkg.priceNgn,
    paymentFrequency: 'weekly',
    durationCount: maxWeeks,
    durationMonths: maxMonths,
    pricingConfig,
  });

  const wishlisted = isPackageWishlisted(pkg.id);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(pkg, maxMonths)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(pkg, maxMonths);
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
            Up to {maxMonths}m / {maxWeeks}w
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
            From {formatNgn(weeklyCalc.periodInstalmentNgn)}/wk · {formatNgn(monthlyCalc.periodInstalmentNgn)}/mo
          </p>

          <div className="grid grid-cols-2 gap-2">
            <span className="py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-center text-xs font-bold text-slate-800 dark:text-slate-200 group-hover:bg-slate-50 dark:group-hover:bg-slate-800">
              Select Plan
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(pkg, 1);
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
