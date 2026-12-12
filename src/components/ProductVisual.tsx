import React, { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Cable,
  Cpu,
  ShieldCheck,
  Sun,
  Zap,
  Package,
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
}

export function ProductVisual({
  imageUrl,
  alt,
  category = 'Solar Package',
  capacityLabel,
  className = 'w-full h-56',
  priority = false,
}: ProductVisualProps) {
  const [imgError, setImgError] = useState(false);

  const safeImageUrl = sanitizeCatalogImageUrl(imageUrl);

  useEffect(() => {
    setImgError(false);
  }, [safeImageUrl]);

  if (safeImageUrl && !imgError) {
    // Render ALL product and solar package photos uncropped via object-contain
    // inside a clean studio container so custom-uploaded artwork is never half-cut.
    return (
      <div
        className={`relative overflow-hidden bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800 p-3 flex items-center justify-center ${className}`}
      >
        <img
          src={safeImageUrl}
          alt={alt}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          fetchPriority={priority ? 'high' : 'auto'}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="max-w-full max-h-full w-auto h-auto object-contain rounded-lg transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  const getIconAndAccent = () => {
    switch (category) {
      case 'Hybrid Inverters':
        return { Icon: Cpu, label: 'HYBRID INVERTER', accent: 'text-emerald-700 dark:text-emerald-400', bg: 'from-emerald-50 via-white to-slate-50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30' };
      case 'Lithium Batteries':
      case 'Tubular Batteries':
        return { Icon: BatteryCharging, label: category.toUpperCase(), accent: 'text-emerald-700 dark:text-emerald-400', bg: 'from-slate-50 via-white to-emerald-50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30' };
      case 'Solar Panels':
        return { Icon: Sun, label: 'PHOTOVOLTAIC ARRAY', accent: 'text-orange-600 dark:text-orange-400', bg: 'from-orange-50/60 via-white to-emerald-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-orange-950/20' };
      case 'Solar Generators':
      case 'Portable Power Stations':
        return { Icon: Zap, label: category.toUpperCase(), accent: 'text-orange-600 dark:text-orange-400', bg: 'from-slate-50 via-white to-orange-50/60 dark:from-slate-900 dark:via-slate-900 dark:to-orange-950/20' };
      case 'Solar Cables':
        return { Icon: Cable, label: 'SOLAR DC CABLING', accent: 'text-slate-700 dark:text-slate-300', bg: 'from-slate-100 via-white to-slate-50 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800' };
      case 'Surge Protection Devices':
        return { Icon: ShieldCheck, label: 'SURGE PROTECTION', accent: 'text-emerald-700 dark:text-emerald-400', bg: 'from-emerald-50/70 via-white to-slate-50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30' };
      case 'Solar Accessories':
        return { Icon: Package, label: 'SOLAR ACCESSORIES', accent: 'text-slate-700 dark:text-slate-300', bg: 'from-slate-50 via-white to-emerald-50/40 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800' };
      default:
        return { Icon: Sun, label: 'COMPLETE SOLAR SYSTEM', accent: 'text-emerald-700 dark:text-emerald-400', bg: 'from-emerald-50 via-white to-orange-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-emerald-950/30' };
    }
  };

  const { Icon, label, accent, bg } = getIconAndAccent();

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br ${bg} border-b border-slate-100 dark:border-slate-800 flex flex-col items-center justify-center p-6 ${className}`}
    >
      <div className="relative z-10 flex flex-col items-center text-center">
        <div className="w-16 h-16 rounded-2xl bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shadow-sm flex items-center justify-center mb-3">
          <Icon className={`w-8 h-8 ${accent}`} strokeWidth={1.75} />
        </div>
        <span className="text-[11px] font-semibold tracking-wider text-slate-500 dark:text-slate-400">
          {capacityLabel ? `${capacityLabel} · ${label}` : label}
        </span>
      </div>
    </div>
  );
}

export function HeroSolarIllustration() {
  const { storeSettings, loadingSettings } = useStore();
  const [heroImgFailed, setHeroImgFailed] = useState(false);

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
    setHeroImgFailed(false);
  }, [mainImageUrl]);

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
      {mainImageUrl && !heroImgFailed ? (
        <img
          src={mainImageUrl}
          alt="OFFNOT ENERGY Residential Hybrid Solar Installation"
          loading="eager"
          decoding="async"
          fetchPriority="high"
          referrerPolicy="no-referrer"
          onError={() => setHeroImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center"
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center opacity-20 pointer-events-none"
        >
          <Sun className="w-44 h-44 text-emerald-400" strokeWidth={1.1} />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/45 to-slate-950/20" />

      {/* Top verified hardware preview chips */}
      <div className="relative z-10 p-4 sm:p-6 flex items-start justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-950/75 backdrop-blur-sm border border-white/15 text-[11px] font-bold tracking-wide text-emerald-300 uppercase">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          {badgeText}
        </span>

        {(thumbOneUrl || thumbTwoUrl) && (
          <div className="hidden sm:flex items-center gap-2">
            {thumbOneUrl && (
              <div className="w-14 h-14 rounded-xl bg-white p-1.5 shadow-md border border-white/20 overflow-hidden">
                <img
                  src={thumbOneUrl}
                  alt={thumbOneAlt}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
            )}
            {thumbTwoUrl && (
              <div className="w-14 h-14 rounded-xl bg-white p-1.5 shadow-md border border-white/20 overflow-hidden">
                <img
                  src={thumbTwoUrl}
                  alt={thumbTwoAlt}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
            )}
          </div>
        )}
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
