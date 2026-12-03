import React, { useMemo, useState } from 'react';
import { Lock, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { PackageGridCard } from '../components/CatalogCards';
import { useStore } from '../context/StoreContext';
import type { SolarPackage } from '../types';

interface PackagesPageProps {
  onSelectPackage: (pkg: SolarPackage, duration?: number) => void;
}

export function PackagesPage({ onSelectPackage }: PackagesPageProps) {
  const { packages, specialPackages, storeSettings, loadingCatalog } = useStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [durationFilter, setDurationFilter] = useState<number>(0);
  const [sortBy, setSortBy] = useState<'featured' | 'price-asc' | 'price-desc'>('featured');
  const [filterOpen, setFilterOpen] = useState(false);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = packages
      .filter((p) => p.isPublished)
      .filter((p) => {
        if (durationFilter > 0) {
          const allowed = p.allowedDurations?.length
            ? p.allowedDurations
            : storeSettings.allowedDurations || [1, 2, 3, 4, 5, 6, 9, 12];
          return allowed.includes(durationFilter);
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
  }, [packages, storeSettings.allowedDurations, searchQuery, durationFilter, sortBy]);

  return (
    <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <span className="inline-block px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-xs font-bold text-emerald-800 dark:text-emerald-300 mb-1.5">
            Complete Solar Systems · Weekly &amp; Monthly Plans (Up to 1 Yr)
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
            OFFNOT Solar Packages
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 max-w-2xl">
            Check what each solar package can carry, then pay the exact amount once or spread weekly /
            monthly up to 12 months. Delivery and installation strictly happen after 100% payment.
          </p>
        </div>
      </div>

      {specialPackages.length > 0 && (
        <div className="rounded-2xl border-2 border-orange-300 dark:border-orange-800 bg-orange-50/70 dark:bg-orange-950/25 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                <Sparkles className="w-4 h-4" />
                Private Offer Prepared Exclusively For Your Account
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
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by capacity (e.g. 4kVA), appliances it carries, or battery..."
            className="w-full pl-10 pr-9 py-2.5 sm:py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFilterOpen((p) => !p)}
          className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold cursor-pointer shrink-0 ${
            filterOpen || durationFilter > 0 || sortBy !== 'featured'
              ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4 text-orange-600 dark:text-orange-400" />
          <span className="hidden sm:inline">Filter &amp; Sort</span>
        </button>
      </div>

      {filterOpen && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 p-4 flex flex-col sm:flex-row gap-3">
          <select
            value={durationFilter}
            onChange={(e) => setDurationFilter(Number(e.target.value))}
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
          >
            <option value={0}>All Payment Durations</option>
            <option value={1}>Supports Full / 1 Month</option>
            <option value={2}>Supports 2 Months</option>
            <option value={3}>Supports 3 Months</option>
            <option value={4}>Supports 4 Months</option>
            <option value={5}>Supports 5 Months</option>
            <option value={6}>Supports 6 Months</option>
            <option value={9}>Supports 9 Months</option>
            <option value={12}>Supports 12 Months (1 Year)</option>
          </select>
          <select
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

      {/* Packages Grid */}
      {loadingCatalog && packages.length === 0 ? (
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
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
          <p className="text-base font-bold text-slate-900 dark:text-white">No matching packages</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Clear your search or duration filter to view all published solar systems.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
          {filtered.map((pkg, idx) => (
            <PackageGridCard
              key={pkg.id}
              pkg={pkg}
              onSelect={onSelectPackage}
              priority={idx < 3}
            />
          ))}
        </div>
      )}

      {/* Strict Policy Footer Callout */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 p-4 sm:p-5 flex items-start gap-3">
        <Lock className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs sm:text-sm text-emerald-950 dark:text-emerald-100">
          <p className="font-bold">Strict Pay-Before-Delivery &amp; Installation Policy</p>
          <p className="text-emerald-900/90 dark:text-emerald-200/80 mt-0.5">
            Weekly &amp; monthly instalment plans up to 1 year are approved by management. Delivery,
            dispatch, and installation strictly begin after 100% full payment has been verified.
          </p>
        </div>
      </div>
    </div>
  );
}
