import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Search, SlidersHorizontal, Sun, X } from 'lucide-react';
import { PackageGridCard } from '../components/CatalogCards';
import { CatalogConnectionNotice } from '../components/CatalogConnectionNotice';
import { useStore } from '../context/StoreContext';
import {
  getActiveMonthlyDurations,
  resolveApprovedServiceChargePercent,
  resolveEffectiveItemPricingConfig,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { SolarPackage } from '../types';

interface PackagesPageProps {
  onSelectPackage: (pkg: SolarPackage, duration?: number) => void;
}

export function PackagesPage({ onSelectPackage }: PackagesPageProps) {
  const { packages, specialPackages, storeSettings, loadingPackages, packagesError, catalogError } = useStore();
  const payOncePct = resolveApprovedServiceChargePercent(
    storeSettings.instalmentPricingConfig,
    'full',
    1
  ).percent;
  const [searchQuery, setSearchQuery] = useState('');
  const [durationFilter, setDurationFilter] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'featured' | 'price-asc' | 'price-desc'>('featured');
  const [filterOpen, setFilterOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const PACKAGES_PER_PAGE = 9;

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, durationFilter, sortBy]);

  const activeGlobalMonthlyDurations = useMemo(
    () => getActiveMonthlyDurations(storeSettings.instalmentPricingConfig),
    [storeSettings.instalmentPricingConfig]
  );

  useEffect(() => {
    if (durationFilter > 0 && !activeGlobalMonthlyDurations.includes(durationFilter)) {
      setDurationFilter(0);
    }
  }, [durationFilter, activeGlobalMonthlyDurations]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = packages
      .filter((p) => p.isPublished)
      .filter((p) => {
        if (durationFilter > 0) {
          if (p.instalmentConfig?.allowInstalment === false) return false;
          const itemPricing = resolveEffectiveItemPricingConfig(
            storeSettings.instalmentPricingConfig,
            p.instalmentConfig,
            p.allowedDurations
          );
          return getActiveMonthlyDurations(itemPricing).includes(durationFilter);
        }
        return true;
      })
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.capacityKva.toLowerCase().includes(q) ||
          p.inverterCapacity.toLowerCase().includes(q) ||
          p.batteryTechnology.toLowerCase().includes(q) ||
          (p.loadCapacity && p.loadCapacity.toLowerCase().includes(q))
      );

    return [...list].sort((a, b) => {
      if (sortBy === 'price-asc') return a.priceNgn - b.priceNgn;
      if (sortBy === 'price-desc') return b.priceNgn - a.priceNgn;
      const featDiff = Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured));
      return featDiff !== 0 ? featDiff : a.priceNgn - b.priceNgn;
    });
  }, [packages, storeSettings.instalmentPricingConfig, searchQuery, durationFilter, sortBy]);

  return (
    <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
            OFFNOT Solar Packages
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl leading-relaxed">
            Save toward reliable solar power like ajo/esusu—not a loan. Choose Pay Once (
            {payOncePct}% service charge) or spread weekly (up to 52 weeks) / monthly (up to 12
            months) with a <strong>100% Locked Price Guarantee</strong>, no hidden fees, and early
            payoff allowed anytime.
          </p>
        </div>
      </div>

      {specialPackages.length > 0 && (
        <div className="rounded-2xl border-2 border-orange-300 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/25 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                <Sun className="w-4 h-4" />
                Private Offer Prepared For Your Account
              </p>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                Special Solar Package{specialPackages.length > 1 ? 's' : ''} For You
              </h2>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {specialPackages.map((sp) => (
              <div key={sp.id} className="space-y-2">
                <PackageGridCard pkg={sp} onSelect={onSelectPackage} priority />
                {sp.specialNote && (
                  <p className="text-xs text-orange-900 dark:text-orange-200 bg-white dark:bg-slate-900 border border-orange-200 dark:border-orange-800 rounded-xl px-3 py-2">
                    <strong>Note:</strong> {sp.specialNote}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search & Filter Row */}
      <div className="flex items-center gap-2.5">
        <div className="relative flex-1">
          <Search aria-hidden="true" className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Search solar packages"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by capacity (e.g. 4kVA), appliances it carries, or battery..."
            className="w-full pl-10 pr-9 py-2.5 sm:py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <button
          type="button"
          aria-label="Filter and sort packages"
          onClick={() => setFilterOpen((p) => !p)}
          className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold cursor-pointer shrink-0 ${
            filterOpen || durationFilter > 0 || sortBy !== 'featured'
              ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
          <span className="hidden sm:inline">Filter &amp; Sort</span>
        </button>
      </div>

      {filterOpen && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 p-4 flex flex-col sm:flex-row gap-3">
          <select
            aria-label="Filter by payment duration"
            value={durationFilter}
            onChange={(e) => setDurationFilter(Number(e.target.value))}
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
          >
            <option value={0}>All Payment Durations</option>
            {activeGlobalMonthlyDurations.map((m) => (
              <option key={m} value={m}>
                Supports {m} {m === 1 ? 'Month' : 'Months'}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort solar packages"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
          >
            <option value="featured">Sort: Featured</option>
            <option value="price-asc">Price: Low to High</option>
            <option value="price-desc">Price: High to Low</option>
          </select>
        </div>
      )}

      {(() => {
        const totalPages = Math.max(1, Math.ceil(filtered.length / PACKAGES_PER_PAGE));
        const safePage = Math.min(currentPage, totalPages);
        const visiblePackages = filtered.slice(
          (safePage - 1) * PACKAGES_PER_PAGE,
          safePage * PACKAGES_PER_PAGE
        );

        if (loadingPackages && packages.length === 0) {
          return (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={`pkgs-skel-${idx}`}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden animate-pulse"
                >
                  <div className="w-full h-52 bg-slate-200/70 dark:bg-slate-800" />
                  <div className="p-5 space-y-3">
                    <div className="h-4 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
                    <div className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/70" />
                  </div>
                </div>
              ))}
            </div>
          );
        }

        if ((packagesError || catalogError) && packages.length === 0) {
          return <CatalogConnectionNotice />;
        }

        if (filtered.length === 0) {
          return (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <p className="text-base font-bold text-slate-900 dark:text-white">No matching packages</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Clear your search or duration filter to view all published solar systems.
              </p>
            </div>
          );
        }

        return (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {visiblePackages.map((pkg, idx) => (
                <PackageGridCard
                  key={pkg.id}
                  pkg={pkg}
                  onSelect={onSelectPackage}
                  priority={idx < 3}
                />
              ))}
            </div>
            {totalPages > 1 && (
              <nav
                aria-label="Solar packages pagination"
                className="flex flex-wrap items-center justify-between gap-3 pt-2"
              >
                <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                  Page {safePage} of {totalPages} · Showing {(safePage - 1) * PACKAGES_PER_PAGE + 1}–
                  {Math.min(safePage * PACKAGES_PER_PAGE, filtered.length)} of {filtered.length}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => {
                      setCurrentPage((p) => Math.max(1, p - 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => {
                      setCurrentPage((p) => Math.min(totalPages, p + 1));
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </nav>
            )}
          </>
        );
      })()}

      {/* Ajo/Esusu Guarantee Footer Callout */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 p-4 sm:p-5 flex items-start gap-3">
        <Lock className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-emerald-950 dark:text-emerald-100">
          <p className="font-bold">100% Locked Price Guarantee · Early Payoff Allowed</p>
          <p className="text-emerald-900/90 dark:text-emerald-200/80 mt-0.5 leading-relaxed">
            Once you start your plan, your solar system price is locked—even if market prices rise
            tomorrow. Clear your remaining balance anytime for immediate delivery or branch pickup.
            Every payment issues a sealed{' '}
            <span className="font-mono-num font-semibold">RCP-*</span> official receipt.{' '}
            {STRICT_RELEASE_POLICY_COPY}
          </p>
        </div>
      </div>
    </div>
  );
}
