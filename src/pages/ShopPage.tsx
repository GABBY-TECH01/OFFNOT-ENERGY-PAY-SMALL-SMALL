import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Search, SlidersHorizontal, X } from 'lucide-react';
import { FeaturedSectionsStrip, ProductGridCard } from '../components/CatalogCards';
import { CatalogConnectionNotice } from '../components/CatalogConnectionNotice';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import {
  resolveApprovedServiceChargePercent,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { PageRoute, Product, ProductCategory } from '../types';
import { formatNgn, getEffectiveProductPrice } from '../utils/instalments';

interface ShopPageProps {
  onNavigate: (route: PageRoute) => void;
  onSelectProduct: (product: Product) => void;
  initialSearch?: string;
  initialCategory?: 'ALL' | ProductCategory;
}

export function ShopPage({
  onNavigate,
  onSelectProduct,
  initialSearch = '',
  initialCategory = 'ALL',
}: ShopPageProps) {
  const { isInstaller } = useAuth();
  const { products, storeSettings, loadingProducts, productsError, catalogError } = useStore();

  const [selectedCategory, setSelectedCategory] = useState<'ALL' | ProductCategory>(initialCategory);
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [sortBy, setSortBy] = useState<'all' | 'featured' | 'price-asc' | 'price-desc' | 'name'>('all');
  const [instalmentOnly, setInstalmentOnly] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 15;

  useEffect(() => {
    setSelectedCategory(initialCategory);
    setCurrentPage(1);
  }, [initialCategory]);

  useEffect(() => {
    setSearchQuery(initialSearch);
    setCurrentPage(1);
  }, [initialSearch]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCategory, searchQuery, sortBy, instalmentOnly]);

  const minInstalmentNgn = storeSettings.minProductInstalmentNgn ?? 100000;

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = products
      .filter((p) => p.isPublished)
      .filter((p) => selectedCategory === 'ALL' || p.category === selectedCategory)
      .filter((p) => {
        if (!instalmentOnly) return true;
        const price = getEffectiveProductPrice(p, isInstaller);
        return p.allowInstalment !== false && price >= minInstalmentNgn;
      })
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.model.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.specs.toLowerCase().includes(q)
      );

    return [...list].sort((a, b) => {
      const priceA = getEffectiveProductPrice(a, isInstaller);
      const priceB = getEffectiveProductPrice(b, isInstaller);
      if (sortBy === 'price-asc') return priceA - priceB;
      if (sortBy === 'price-desc') return priceB - priceA;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'featured') {
        return Number(Boolean(b.isBestSeller)) - Number(Boolean(a.isBestSeller));
      }
      return 0;
    });
  }, [
    products,
    selectedCategory,
    instalmentOnly,
    minInstalmentNgn,
    searchQuery,
    sortBy,
    isInstaller,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedProducts = filteredProducts.slice(
    (safePage - 1) * ITEMS_PER_PAGE,
    safePage * ITEMS_PER_PAGE
  );

  return (
    <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
      {/* Top Search & Filter Bar (matches clean mobile + desktop app layout) */}
      <div className="flex items-center gap-2.5">
        <div className="relative flex-1">
          <Search aria-hidden="true" className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Search solar products"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search inverters, batteries, solar panels, cables..."
            className="w-full pl-10 pr-9 py-2.5 sm:py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700 shadow-2xs"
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
          onClick={() => setFilterOpen((prev) => !prev)}
          aria-label="Filter and sort products"
          className={`min-h-[44px] min-w-[44px] px-3 rounded-xl border inline-flex items-center justify-center gap-2 text-xs font-bold transition-colors cursor-pointer shrink-0 ${
            filterOpen || instalmentOnly || sortBy !== 'all'
              ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4 text-orange-600 dark:text-orange-400" />
          <span className="hidden sm:inline">Filter &amp; Sort</span>
        </button>
      </div>

      {/* Expandable Filter & Sort Panel */}
      {filterOpen && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={instalmentOnly}
                onChange={(e) => setInstalmentOnly(e.target.checked)}
                className="w-4 h-4 accent-emerald-700 rounded"
              />
              <span>Only show instalment-eligible items ({formatNgn(minInstalmentNgn)}+)</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="shop-sort" className="text-xs text-slate-600 dark:text-slate-300">
              Sort by:
            </label>
            <select
              id="shop-sort"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-100"
            >
              <option value="all">All Products</option>
              <option value="featured">Best Sellers</option>
              <option value="price-asc">Price: Low to High</option>
              <option value="price-desc">Price: High to Low</option>
              <option value="name">Name: A to Z</option>
            </select>
          </div>
        </div>
      )}

      {/* All Categories Strip */}
      <FeaturedSectionsStrip
        selectedCategory={selectedCategory}
        onSelectCategory={setSelectedCategory}
        onOpenPackages={() => onNavigate('packages')}
        headingLabel="All Categories"
        showAllCategoriesTile
        showPackagesTile={false}
      />

      {/* Section Header */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="flex items-baseline gap-2">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            {selectedCategory === 'ALL' ? 'All Products' : selectedCategory}
          </h1>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
            ({filteredProducts.length})
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('packages')}
          className="text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
        >
          Solar Packages →
        </button>
      </div>

      {/* Product Grid */}
      {loadingProducts && products.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={`shop-skel-${idx}`}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden animate-pulse"
            >
              <div className="w-full h-36 sm:h-48 bg-slate-200/70 dark:bg-slate-800" />
              <div className="p-3.5 space-y-2.5">
                <div className="h-3.5 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-3/5 rounded bg-slate-100 dark:bg-slate-800/70" />
                <div className="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : (productsError || catalogError) && products.length === 0 ? (
        <CatalogConnectionNotice />
      ) : filteredProducts.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <p className="text-base font-bold text-slate-900 dark:text-white">
            No matching products found
          </p>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Try clearing your search or switching back to all categories.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('ALL');
              setSearchQuery('');
              setInstalmentOnly(false);
            }}
            className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
            {paginatedProducts.map((product, index) => (
              <ProductGridCard
                key={product.id}
                product={product}
                onSelect={onSelectProduct}
                priority={index < 5}
              />
            ))}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label="Product catalog pagination"
              className="flex flex-wrap items-center justify-between gap-3 pt-2"
            >
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-num">
                Page {safePage} of {totalPages} · Showing {(safePage - 1) * ITEMS_PER_PAGE + 1}–
                {Math.min(safePage * ITEMS_PER_PAGE, filteredProducts.length)} of{' '}
                {filteredProducts.length}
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
      )}

      {/* Policy Assurance Strip */}
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35 p-4 flex items-center gap-3 text-xs text-emerald-950 dark:text-emerald-100">
        <Lock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
        <p>
          <strong>OFFNOT ENERGY Policy:</strong> Pay Once carries a{' '}
          {resolveApprovedServiceChargePercent(storeSettings.instalmentPricingConfig, 'full', 1).percent}%
          {' '}service charge, or choose an approved weekly (1–52w) / monthly (1–12m) plan on orders from{' '}
          {formatNgn(minInstalmentNgn)}. {STRICT_RELEASE_POLICY_COPY}
        </p>
      </div>
    </div>
  );
}
