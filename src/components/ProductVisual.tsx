import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Cable,
  Cpu,
  Package,
  RefreshCw,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { ProductCategory } from '../types';
import { DEFAULT_HERO_SHOWCASE } from '../utils/seedData';
import { sanitizeCatalogImageUrl } from '../utils/sanitize';

interface ProductVisualProps {
  imageUrl?: string;
  alt: string;
  category?: ProductCategory | 'Solar Package';
  capacityLabel?: string;
  className?: string;
  priority?: boolean;
  isCatalogLoading?: boolean;
}

function appendRetryParam(url: string, attempt: number): string {
  if (attempt <= 0) return url;
  if (!/^https?:\/\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('retry', String(attempt));
    return parsed.toString();
  } catch {
    return url;
  }
}

function getPlaceholderCategoryIcon(category?: ProductCategory | 'Solar Package') {
  switch (category) {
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

export function ProductVisual({
  imageUrl,
  alt,
  category,
  capacityLabel,
  className = 'w-full h-56',
  priority = false,
  isCatalogLoading,
}: ProductVisualProps) {
  const { loadingCatalog } = useStore();
  const catalogPending = isCatalogLoading ?? loadingCatalog;
  const safeImageUrl = sanitizeCatalogImageUrl(imageUrl);
  const PlaceholderIcon = getPlaceholderCategoryIcon(category);

  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(() =>
    safeImageUrl ? 'loading' : 'loaded'
  );
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setRetryCount(0);
  }, [safeImageUrl]);

  const effectiveSrc = useMemo(
    () => (safeImageUrl ? appendRetryParam(safeImageUrl, retryCount) : ''),
    [safeImageUrl, retryCount]
  );

  useLayoutEffect(() => {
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

  if (catalogPending && !safeImageUrl) {
    return (
      <div
        aria-label={`Loading ${alt}`}
        className={`relative overflow-hidden bg-slate-100 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-800 animate-pulse ${className}`}
      />
    );
  }

  if (effectiveSrc && status !== 'error') {
    return (
      <div
        className={`relative overflow-hidden bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 p-3 flex items-center justify-center ${className}`}
      >
        {status === 'loading' && (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-slate-100 dark:bg-slate-800/80 animate-pulse"
          />
        )}
        <img
          ref={imgRef}
          key={effectiveSrc}
          src={effectiveSrc}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={`relative z-10 max-w-full max-h-full w-auto h-auto object-contain rounded-lg transition-all duration-300 group-hover:scale-[1.03] ${
            status === 'loaded' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      </div>
    );
  }

  if (safeImageUrl && status === 'error') {
    return (
      <div
        className={`relative overflow-hidden bg-slate-50 dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 flex flex-col items-center justify-center gap-2 p-4 text-center ${className}`}
      >
        <p className="text-[11px] font-extrabold tracking-wider uppercase">
          <span className="text-emerald-700 dark:text-emerald-400">OFFNOT</span>{' '}
          <span className="text-orange-600 dark:text-orange-400">ENERGY</span>
        </p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          Photo failed to load
        </p>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setStatus('loading');
            setRetryCount((prev) => prev + 1);
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] font-bold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          Retry
        </button>
      </div>
    );
  }

  const isPackageVisual = category === 'Solar Package';
  return (
    <div
      aria-label={alt}
      className={`relative overflow-hidden bg-gradient-to-br from-slate-50 via-white to-emerald-50/45 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30 border-b border-slate-100 dark:border-slate-800 flex flex-col items-center justify-center gap-2 p-4 text-center ${className}`}
    >
      <div
        className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
          isPackageVisual
            ? 'bg-orange-50 dark:bg-orange-950/45 border-orange-200/80 dark:border-orange-900/60 text-orange-600 dark:text-orange-400'
            : 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-200/80 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-400'
        }`}
      >
        <PlaceholderIcon className="w-5 h-5" strokeWidth={1.75} />
      </div>
      <div className="space-y-0.5">
        <p className="text-[11px] font-extrabold tracking-wider uppercase">
          <span className="text-emerald-700 dark:text-emerald-400">OFFNOT</span>{' '}
          <span className="text-orange-600 dark:text-orange-400">ENERGY</span>
        </p>
        {(capacityLabel || category) && (
          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate max-w-[160px]">
            {capacityLabel ? `${capacityLabel} Solar System` : category}
          </p>
        )}
      </div>
    </div>
  );
}

export function GalleryThumbnail({
  imageUrl,
  alt,
  active,
  onSelect,
}: {
  imageUrl: string;
  alt: string;
  active: boolean;
  onSelect: () => void;
}) {
  const safeUrl = sanitizeCatalogImageUrl(imageUrl);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>(() =>
    safeUrl ? 'loading' : 'error'
  );
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setRetryCount(0);
  }, [safeUrl]);

  const effectiveSrc = useMemo(
    () => (safeUrl ? appendRetryParam(safeUrl, retryCount) : ''),
    [safeUrl, retryCount]
  );

  useLayoutEffect(() => {
    if (!effectiveSrc) {
      setStatus('error');
      return;
    }
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setStatus('loaded');
    } else {
      setStatus('loading');
    }
  }, [effectiveSrc]);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      aria-label={alt}
      className={`relative w-16 h-16 rounded-xl border-2 bg-white dark:bg-slate-900 p-1 overflow-hidden shrink-0 cursor-pointer transition-all flex items-center justify-center ${
        active
          ? 'border-emerald-700 dark:border-emerald-400 shadow-xs'
          : 'border-slate-200 dark:border-slate-800 opacity-75 hover:opacity-100'
      }`}
    >
      {status === 'loading' && (
        <div className="absolute inset-1 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
      )}
      {status === 'error' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setStatus('loading');
            setRetryCount((r) => r + 1);
          }}
          aria-label="Retry thumbnail image"
          className="p-1 rounded text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      ) : (
        <img
          ref={imgRef}
          key={effectiveSrc}
          src={effectiveSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setStatus('loaded')}
          onError={() => setStatus('error')}
          className={`relative z-10 w-full h-full object-contain rounded-lg transition-opacity duration-200 ${
            status === 'loaded' ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}

export function HeroSolarIllustration() {
  const { storeSettings, loadingSettings } = useStore();
  const [heroRetry, setHeroRetry] = useState(0);
  const [heroImgStatus, setHeroImgStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [thumbOneFailed, setThumbOneFailed] = useState(false);
  const [thumbTwoFailed, setThumbTwoFailed] = useState(false);
  const heroImgRef = useRef<HTMLImageElement | null>(null);

  const badgeText =
    storeSettings.heroBadgeText?.trim() || DEFAULT_HERO_SHOWCASE.heroBadgeText;
  const eyebrowText =
    storeSettings.heroEyebrowText?.trim() || DEFAULT_HERO_SHOWCASE.heroEyebrowText;
  const titleText =
    storeSettings.heroTitleText?.trim() || DEFAULT_HERO_SHOWCASE.heroTitleText;
  const mainImageUrl = sanitizeCatalogImageUrl(
    storeSettings.heroMainImageUrl,
    DEFAULT_HERO_SHOWCASE.heroMainImageUrl
  );
  const thumbOneUrl = sanitizeCatalogImageUrl(
    storeSettings.heroThumbOneUrl,
    DEFAULT_HERO_SHOWCASE.heroThumbOneUrl
  );
  const thumbOneAlt =
    storeSettings.heroThumbOneAlt?.trim() || DEFAULT_HERO_SHOWCASE.heroThumbOneAlt;
  const thumbTwoUrl = sanitizeCatalogImageUrl(
    storeSettings.heroThumbTwoUrl,
    DEFAULT_HERO_SHOWCASE.heroThumbTwoUrl
  );
  const thumbTwoAlt =
    storeSettings.heroThumbTwoAlt?.trim() || DEFAULT_HERO_SHOWCASE.heroThumbTwoAlt;
  const m1Label =
    storeSettings.heroMetricOneLabel?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricOneLabel;
  const m1Value =
    storeSettings.heroMetricOneValue?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricOneValue;
  const m2Label =
    storeSettings.heroMetricTwoLabel?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel;
  const m2Value =
    storeSettings.heroMetricTwoValue?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricTwoValue;
  const m3Label =
    storeSettings.heroMetricThreeLabel?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel;
  const m3Value =
    storeSettings.heroMetricThreeValue?.trim() || DEFAULT_HERO_SHOWCASE.heroMetricThreeValue;

  useEffect(() => {
    setHeroRetry(0);
  }, [mainImageUrl]);

  useEffect(() => {
    setThumbOneFailed(false);
  }, [thumbOneUrl]);

  useEffect(() => {
    setThumbTwoFailed(false);
  }, [thumbTwoUrl]);

  const effectiveHeroSrc = useMemo(
    () => (mainImageUrl ? appendRetryParam(mainImageUrl, heroRetry) : ''),
    [mainImageUrl, heroRetry]
  );

  useLayoutEffect(() => {
    if (!effectiveHeroSrc) {
      setHeroImgStatus('loaded');
      return;
    }
    const el = heroImgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setHeroImgStatus('loaded');
    } else {
      setHeroImgStatus('loading');
    }
  }, [effectiveHeroSrc]);

  if (loadingSettings) {
    return (
      <div
        aria-label="Loading solar showcase"
        className="relative w-full h-full min-h-[320px] sm:min-h-[380px] lg:min-h-[460px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 animate-pulse flex flex-col justify-between p-6"
      >
        <div className="h-7 w-40 rounded-lg bg-slate-800" />
        <div className="space-y-3 mt-auto">
          <div className="h-3 w-48 rounded bg-slate-800" />
          <div className="h-6 w-3/4 rounded bg-slate-800" />
          <div className="grid grid-cols-3 gap-3 pt-4 border-t border-slate-800">
            <div className="h-8 rounded bg-slate-800" />
            <div className="h-8 rounded bg-slate-800" />
            <div className="h-8 rounded bg-slate-800" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[320px] sm:min-h-[380px] lg:min-h-[460px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950/90 flex flex-col justify-between shadow-lg">
      {effectiveHeroSrc && heroImgStatus !== 'error' && (
        <>
          {heroImgStatus === 'loading' && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-slate-800/80 animate-pulse"
            />
          )}
          <img
            ref={heroImgRef}
            key={effectiveHeroSrc}
            src={effectiveHeroSrc}
            alt="OFFNOT ENERGY Residential Hybrid Solar Installation"
            loading="eager"
            decoding="async"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            onLoad={() => setHeroImgStatus('loaded')}
            onError={() => setHeroImgStatus('error')}
            className={`absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-300 ${
              heroImgStatus === 'loaded' ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-slate-950/20" />

      {/* Top verified hardware preview chips */}
      <div className="relative z-10 p-4 sm:p-6 flex items-start justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950/75 backdrop-blur-sm border border-white/15 text-[11px] font-bold tracking-wide text-emerald-300 uppercase">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          {badgeText}
        </span>

        <div className="flex items-center gap-2">
          {mainImageUrl && heroImgStatus === 'error' && (
            <button
              type="button"
              onClick={() => {
                setHeroImgStatus('loading');
                setHeroRetry((r) => r + 1);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950/85 border border-white/20 text-[11px] font-bold text-white hover:bg-slate-900 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Photo
            </button>
          )}
          {((thumbOneUrl && !thumbOneFailed) || (thumbTwoUrl && !thumbTwoFailed)) && (
            <div className="hidden sm:flex items-center gap-2">
              {thumbOneUrl && !thumbOneFailed && (
                <div className="w-14 h-14 rounded-xl bg-white p-1.5 shadow-md border border-white/20 overflow-hidden">
                  <img
                    src={thumbOneUrl}
                    alt={thumbOneAlt}
                    loading="eager"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setThumbOneFailed(true)}
                    className="w-full h-full object-contain"
                  />
                </div>
              )}
              {thumbTwoUrl && !thumbTwoFailed && (
                <div className="w-14 h-14 rounded-xl bg-white p-1.5 shadow-md border border-white/20 overflow-hidden">
                  <img
                    src={thumbTwoUrl}
                    alt={thumbTwoAlt}
                    loading="eager"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setThumbTwoFailed(true)}
                    className="w-full h-full object-contain"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom architectural key policy metrics */}
      <div className="relative z-10 p-5 sm:p-7 pt-10 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-transparent">
        <div className="mb-4">
          <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300 mb-1">
            {eyebrowText}
          </p>
          <p className="text-base sm:text-lg font-extrabold text-white leading-snug">
            {titleText}
          </p>
        </div>

        <div className="grid grid-cols-3 gap-3 pt-4 border-t border-white/15 text-white">
          <div>
            <p className="text-[11px] text-emerald-300 font-medium">{m1Label}</p>
            <p className="text-sm sm:text-base font-bold font-mono-num">{m1Value}</p>
          </div>
          <div>
            <p className="text-[11px] text-amber-300 font-medium">{m2Label}</p>
            <p className="text-sm sm:text-base font-bold">{m2Value}</p>
          </div>
          <div>
            <p className="text-[11px] text-emerald-300 font-medium">{m3Label}</p>
            <p className="text-sm sm:text-base font-bold">{m3Value}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
