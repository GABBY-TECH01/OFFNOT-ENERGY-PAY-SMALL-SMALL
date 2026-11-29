import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { useStore } from '../context/StoreContext';
import type { PageRoute } from '../types';

interface BannerSlideshowProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute) => void;
}

const TARGET_ROUTES: PageRoute[] = ['home', 'shop', 'packages', 'contact', 'account'];

const THEME_STYLES: Record<string, string> = {
  emerald:
    'bg-gradient-to-r from-emerald-950 via-emerald-800 to-slate-900 text-white border-emerald-700/60',
  slate:
    'bg-gradient-to-r from-slate-950 via-slate-800 to-emerald-900 text-white border-slate-700/60',
  orange:
    'bg-gradient-to-r from-slate-950 via-orange-700 to-amber-600 text-white border-orange-500/60',
  teal:
    'bg-gradient-to-r from-teal-950 via-emerald-800 to-cyan-900 text-white border-teal-700/60',
};

export function BannerSlideshow({ currentRoute, onNavigate }: BannerSlideshowProps) {
  const { activeBanners, loadingBanners } = useStore();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const isTargetRoute = TARGET_ROUTES.includes(currentRoute);
  const visible = isTargetRoute && activeBanners.length > 0;
  const safeIndex = activeBanners.length > 0 ? index % activeBanners.length : 0;

  useEffect(() => {
    for (const slide of activeBanners) {
      if (slide.imageUrl) {
        const preload = new Image();
        preload.src = slide.imageUrl;
      }
    }
  }, [activeBanners]);

  useEffect(() => {
    if (!visible || activeBanners.length <= 1 || paused) return;
    const timer = window.setInterval(() => {
      setIndex((prev) => (prev + 1) % activeBanners.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [visible, activeBanners.length, paused]);

  if (isTargetRoute && loadingBanners && activeBanners.length === 0) {
    return (
      <section
        aria-label="Loading promotional banner"
        className="w-full bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800"
      >
        <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 pt-2.5 pb-1.5">
          <div className="w-full aspect-[8/1] rounded-2xl bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        </div>
      </section>
    );
  }

  if (!visible) return null;

  const activeSlide = activeBanners[safeIndex] || activeBanners[0];
  const isImageOnly =
    Boolean(activeSlide.imageUrl) &&
    (activeSlide.displayMode === 'image_only' ||
      (!activeSlide.displayMode && !activeSlide.title?.trim()));

  const gradientClass =
    THEME_STYLES[activeSlide.themeVariant || 'emerald'] || THEME_STYLES.emerald;

  const goPrev = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length);
  };

  const goNext = (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setIndex((prev) => (prev + 1) % activeBanners.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
    setPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const startX = touchStartX.current;
    const endX = e.changedTouches[0]?.clientX ?? null;
    touchStartX.current = null;
    setPaused(false);
    if (startX !== null && endX !== null && activeBanners.length > 1) {
      const delta = endX - startX;
      if (delta > 40) goPrev();
      else if (delta < -40) goNext();
    }
  };

  return (
    <section
      aria-label="OFFNOT ENERGY Promotional Banner Slideshow"
      className="w-full bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 pt-2.5 pb-1.5">
        {isImageOnly ? (
          <div
            role="button"
            tabIndex={0}
            onClick={() => onNavigate(activeSlide.ctaRoute)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate(activeSlide.ctaRoute);
              }
            }}
            className="group relative w-full aspect-[8/1] rounded-2xl overflow-hidden shadow-xs cursor-pointer bg-slate-100 dark:bg-slate-900"
          >
            <img
              src={activeSlide.imageUrl}
              alt={activeSlide.title || 'OFFNOT ENERGY Promotional Banner'}
              loading="eager"
              decoding="async"
              fetchPriority="high"
              className="w-full h-full object-cover object-center block"
            />

            {activeBanners.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous Banner Slide"
                  className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/40 hover:bg-black/65 text-white absolute left-3 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next Banner Slide"
                  className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/40 hover:bg-black/65 text-white absolute right-3 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <div
                  className="hidden sm:flex absolute bottom-2 left-1/2 -translate-x-1/2 items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/30 backdrop-blur-[2px]"
                  onClick={(e) => e.stopPropagation()}
                >
                  {activeBanners.map((slide, idx) => (
                    <button
                      key={slide.id}
                      type="button"
                      aria-label={`Banner slide ${idx + 1}`}
                      onClick={() => setIndex(idx)}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        idx === safeIndex
                          ? 'w-4 bg-white shadow-xs'
                          : 'w-1.5 bg-white/60 hover:bg-white/90'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div
            role="button"
            tabIndex={0}
            onClick={() => onNavigate(activeSlide.ctaRoute)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate(activeSlide.ctaRoute);
              }
            }}
            className={`relative w-full aspect-[8/1] rounded-2xl border overflow-hidden shadow-xs cursor-pointer transition-all flex items-center ${gradientClass}`}
          >
            {activeSlide.imageUrl ? (
              <>
                <img
                  src={activeSlide.imageUrl}
                  alt={activeSlide.title}
                  loading="eager"
                  decoding="async"
                  fetchPriority="high"
                  className="absolute inset-0 w-full h-full object-cover object-center"
                />
                <div className="absolute inset-0 bg-gradient-to-r from-slate-950/75 via-slate-950/45 to-slate-950/70" />
              </>
            ) : null}

            <div className="relative z-10 w-full px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
              {activeBanners.length > 1 && (
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous Banner Slide"
                  className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/25 hover:bg-black/45 text-white shrink-0 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}

              <div className="flex-1 min-w-0 flex items-center justify-between gap-2 sm:gap-4">
                <div className="min-w-0 flex items-center gap-2 sm:gap-2.5">
                  <Sparkles className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-amber-300 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[11px] sm:text-sm md:text-base font-extrabold tracking-wide uppercase truncate">
                      {activeSlide.title}
                    </p>
                    {activeSlide.subtitle && (
                      <p className="hidden sm:block text-xs text-white/90 truncate mt-0.5">
                        {activeSlide.subtitle}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 sm:gap-2.5 shrink-0">
                  {activeBanners.length > 1 && (
                    <div
                      className="hidden sm:flex items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {activeBanners.map((slide, idx) => (
                        <button
                          key={slide.id}
                          type="button"
                          aria-label={`Banner slide ${idx + 1}`}
                          onClick={() => setIndex(idx)}
                          className={`h-1.5 rounded-full transition-all cursor-pointer ${
                            idx === safeIndex ? 'w-4 bg-amber-300' : 'w-1.5 bg-white/45 hover:bg-white/75'
                          }`}
                        />
                      ))}
                    </div>
                  )}

                  <span className="inline-flex items-center px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg bg-white text-slate-900 text-[10px] sm:text-xs font-extrabold whitespace-nowrap shadow-xs">
                    {activeSlide.ctaText} →
                  </span>
                </div>
              </div>

              {activeBanners.length > 1 && (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next Banner Slide"
                  className="hidden sm:inline-flex items-center justify-center w-8 h-8 rounded-full bg-black/25 hover:bg-black/45 text-white shrink-0 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
