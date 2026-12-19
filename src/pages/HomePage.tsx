import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HeadphonesIcon,
  Lock,
  Search,
  ShieldCheck,
  Star,
  Users,
  Wrench,
} from 'lucide-react';
import { BranchMap } from '../components/BranchMap';
import {
  FeaturedSectionsStrip,
  PackageGridCard,
  ProductGridCard,
} from '../components/CatalogCards';
import { CatalogConnectionNotice } from '../components/CatalogConnectionNotice';
import { HeroSolarIllustration } from '../components/ProductVisual';
import { useStore } from '../context/StoreContext';
import {
  resolveApprovedServiceChargePercent,
  STRICT_RELEASE_POLICY_COPY,
} from '../shared/instalmentPricing';
import type { PageRoute, Product, ProductCategory, SolarPackage } from '../types';

interface HomePageProps {
  onNavigate: (route: PageRoute, section?: string) => void;
  onSelectPackage: (pkg: SolarPackage, duration?: number) => void;
  onSelectProduct: (product: Product) => void;
  onBrowseCategory: (category: ProductCategory) => void;
  onSearchShop: (query: string) => void;
}

const SERVICES_LIST = [
  'Solar system sales and installation',
  'Inverter and battery sales',
  'Solar panel supply',
  'Solar accessories and electrical protection devices',
  'Residential and commercial solar solutions',
  'Solar system maintenance and upgrades',
  'Wholesale and retail distribution',
  'Nationwide delivery and installation support',
  'Technical consultation and customer support',
];

function buildHomeFaqs(payOncePct: number) {
  return [
    {
      q: 'How do OFFNOT ENERGY weekly & monthly instalment plans work?',
      a: `Select any solar package or eligible hardware from ₦100,000+, choose Pay Once (${payOncePct}% service charge), Monthly (1 to 12 months), or Weekly (1 to 52 weeks), and pay your 1st instalment right away via Paystack Titan or verified bank transfer.`,
    },
    {
      q: 'When will my solar package or hardware be delivered and installed?',
      a: STRICT_RELEASE_POLICY_COPY,
    },
    {
      q: 'Can I buy individual inverters, batteries, or panels on weekly or monthly instalment?',
      a: `Yes! Visit the Shop page to buy Hybrid Inverters, Lithium Batteries, Tubular Batteries, Solar Panels, Solar Generators, Portable Power Stations, and Accessories outright (${payOncePct}% service charge) or spread eligible orders over approved weekly/monthly plans.`,
    },
    {
      q: 'How are instalment service charges calculated?',
      a: `Pay Once carries our active Pay Once rate (${payOncePct}% service charge). For approved instalment plans, a single duration-based service charge percentage is calculated once against the original product price (never compounded monthly or weekly) and clearly displayed before checkout.`,
    },
  ];
}

export function HomePage({
  onNavigate,
  onSelectPackage,
  onSelectProduct,
  onBrowseCategory,
  onSearchShop,
}: HomePageProps) {
  const {
    packages,
    products,
    reviews,
    loadingProducts,
    loadingPackages,
    catalogError,
    productsError,
    packagesError,
    storeSettings,
  } = useStore();
  const payOncePct = resolveApprovedServiceChargePercent(
    storeSettings.instalmentPricingConfig,
    'full',
    1
  ).percent;
  const homeFaqs = buildHomeFaqs(payOncePct);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [homeQuery, setHomeQuery] = useState('');

  const supportPhone = storeSettings.supportPhone || '07047053453';
  const tagline = storeSettings.companyTagline || 'CLEAN ENERGY, STRONGER TOMORROW';
  const branches = storeSettings.branches || [];

  const featuredPackages = packages.filter((p) => p.isPublished).slice(0, 3);
  const publishedProducts = products.filter((p) => p.isPublished);
  const bestProducts = publishedProducts.filter((p) => p.isBestSeller);
  const gridProducts = (bestProducts.length >= 6 ? bestProducts : publishedProducts).slice(0, 10);
  const publishedReviews = reviews.filter((r) => r.isPublished);
  const showSingleStoreNotice = Boolean(
    catalogError &&
      ((productsError && publishedProducts.length === 0 && !loadingProducts) ||
        (packagesError && featuredPackages.length === 0 && !loadingPackages))
  );
  const branchSummary =
    branches.length > 0
      ? branches
          .map((b) =>
            b.name
              .replace(/^OFFNOT\s+ENERGY\s*[—–-]\s*/i, '')
              .replace(/\s+branch$/i, '')
              .trim()
          )
          .filter(Boolean)
          .map((label) =>
            label.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
          )
          .join(' · ')
      : 'Dugbe · Dalute';

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSearchShop(homeQuery.trim());
  };

  return (
    <div className="bg-white dark:bg-slate-950">
      {/* 1. QUICK STOREFRONT SEARCH & FEATURED SECTIONS STRIP */}
      <section className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 pt-4 pb-6 space-y-5">
        <form onSubmit={handleSearchSubmit} className="flex items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={homeQuery}
              onChange={(e) => setHomeQuery(e.target.value)}
              placeholder="Search solar packages, inverters, batteries..."
              className="w-full pl-10 pr-4 py-2.5 sm:py-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700 shadow-2xs"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-emerald-700 text-white text-xs sm:text-sm font-bold hover:bg-emerald-800 transition-colors cursor-pointer shrink-0"
          >
            Search
          </button>
        </form>

        <FeaturedSectionsStrip
          selectedCategory="ALL"
          onSelectCategory={(cat) => {
            if (cat === 'ALL') onNavigate('shop');
            else onBrowseCategory(cat);
          }}
          onOpenPackages={() => onNavigate('packages')}
          headingLabel="All Categories"
        />
      </section>

      {/* 2. HERO SECTION */}
      <section className="border-y border-slate-200 dark:border-slate-800 bg-gradient-to-b from-emerald-50/45 via-white to-white dark:from-emerald-950/25 dark:via-slate-950 dark:to-slate-950">
        <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-8 sm:py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-xs font-bold tracking-widest text-orange-600 dark:text-orange-400 uppercase mb-2.5">
              OFFNOT ENERGY · {tagline}
            </p>
            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight leading-[1.12] mb-4 [text-wrap:balance]">
              POWER YOUR HOME. PAY AT YOUR CONVENIENCE.
            </h1>
            <p className="text-sm sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed mb-6 max-w-xl">
              Shop genuine solar hardware and complete systems from OFFNOT ENERGY. Pay once with
              0% service charge or spread across approved weekly or monthly plans, with delivery
              and installation after verified full payment.
            </p>

            <div className="flex flex-wrap items-center gap-3 mb-7">
              <button
                type="button"
                onClick={() => onNavigate('packages')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-emerald-700 text-white text-xs sm:text-sm font-bold hover:bg-emerald-800 transition-colors shadow-xs cursor-pointer whitespace-nowrap"
              >
                EXPLORE SOLAR PACKAGES
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('shop')}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-xs sm:text-sm font-bold hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                SHOP ALL PRODUCTS
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
              <div>
                <p className="font-bold text-slate-900 dark:text-slate-100 text-sm">Up to 1 Year</p>
                <p>Weekly (1–52w) &amp; Monthly (1–12m)</p>
              </div>
              <div>
                <p className="font-bold text-slate-900 dark:text-slate-100 text-sm">Ibadan &amp; Nationwide</p>
                <p className="leading-snug">{branchSummary}</p>
              </div>
              <div className="col-span-2 sm:col-span-1">
                <p className="font-bold text-slate-900 dark:text-slate-100 text-sm">Pay-Before-Delivery</p>
                <p>Verified 100% Release Policy</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6">
            <HeroSolarIllustration />
          </div>
        </div>
      </section>

      {/* SINGLE DISCREET CONNECTION NOTICE (never repeated across sections) */}
      {showSingleStoreNotice && (
        <section className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 pt-6">
          <CatalogConnectionNotice compact />
        </section>
      )}

      {/* 3. ALL PRODUCTS STOREFRONT GRID (hidden gracefully when genuinely empty or errored) */}
      {(loadingProducts || gridProducts.length > 0) && (
        <section className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-10 sm:py-14 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-block px-2.5 py-1 rounded-md bg-orange-50 dark:bg-orange-950/50 text-xs font-bold text-orange-700 dark:text-orange-400">
                All products
              </span>
              <h2 className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white">
                Solar Hardware &amp; Equipment
              </h2>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              See all
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-5">
            {loadingProducts && gridProducts.length === 0
              ? Array.from({ length: 5 }).map((_, idx) => (
                  <div
                    key={`prod-skel-${idx}`}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden animate-pulse"
                  >
                    <div className="w-full h-36 sm:h-48 bg-slate-200/70 dark:bg-slate-800" />
                    <div className="p-3.5 space-y-2.5">
                      <div className="h-3.5 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/70" />
                    </div>
                  </div>
                ))
              : gridProducts.map((product, idx) => (
                  <ProductGridCard
                    key={product.id}
                    product={product}
                    onSelect={onSelectProduct}
                    priority={idx < 5}
                  />
                ))}
          </div>

          {publishedProducts.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('shop')}
              className="w-full py-3.5 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              See all products ({publishedProducts.length})
            </button>
          )}
        </section>
      )}

      {/* 4. FEATURED SOLAR PACKAGES (hidden gracefully when genuinely empty or errored) */}
      {(loadingPackages || featuredPackages.length > 0) && (
        <section className="bg-slate-50/70 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800 py-10 sm:py-14">
          <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-1">
                  Complete Solar Systems · Weekly &amp; Monthly Instalments
                </p>
                <h2 className="text-xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                  Featured Solar Packages
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('packages')}
                className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                View All Solar Packages
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {loadingPackages && featuredPackages.length === 0
                ? Array.from({ length: 3 }).map((_, idx) => (
                    <div
                      key={`pkg-skel-${idx}`}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden animate-pulse"
                    >
                      <div className="w-full h-52 bg-slate-200/70 dark:bg-slate-800" />
                      <div className="p-5 space-y-3">
                        <div className="h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                        <div className="h-12 rounded bg-slate-100 dark:bg-slate-800/70" />
                      </div>
                    </div>
                  ))
                : featuredPackages.map((pkg, idx) => (
                    <PackageGridCard
                      key={pkg.id}
                      pkg={pkg}
                      onSelect={onSelectPackage}
                      priority={idx === 0}
                    />
                  ))}
            </div>
          </div>
        </section>
      )}

      {/* 5. HOW IT WORKS + STRICT POLICY BAR */}
      <section className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="max-w-2xl mb-8">
          <p className="text-xs font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase mb-1.5">
            Transparent Instalment Process
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mb-2">
            How OFFNOT ENERGY Instalments Work
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Own genuine solar equipment in four clear steps under our Pay-Before-Delivery guarantee.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
          {[
            {
              step: '01',
              title: 'Choose package or hardware',
              desc: 'Check specifications and what each solar package can carry before ordering.',
            },
            {
              step: '02',
              title: 'Pick Pay Once, Weekly, or Monthly',
              desc: `Pay Once (${payOncePct}% service charge) or spread weekly (1–52w) / monthly (1–12m) with clear rates.`,
            },
            {
              step: '03',
              title: 'Complete payments on schedule',
              desc: 'Once started, pay online via Paystack Titan or verified bank transfer and download receipts.',
            },
            {
              step: '04',
              title: 'Delivery & engineering install',
              desc: 'When your balance reaches ₦0 and payment is verified, our engineers schedule delivery and installation.',
            },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col"
            >
              <span className="text-2xl font-extrabold text-emerald-700 dark:text-emerald-400 font-mono-num mb-2">
                {item.step}
              </span>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 mb-1.5 leading-snug">
                {item.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {item.desc}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-8 rounded-2xl bg-emerald-950 text-white p-5 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold">
                Strict Policy: Complete Payment Before Delivery &amp; Installation
              </p>
              <p className="text-xs text-emerald-100/90 mt-0.5">
                {STRICT_RELEASE_POLICY_COPY}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('how-it-works')}
            className="px-4 py-2.5 rounded-xl bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Read Full Policy
          </button>
        </div>
      </section>

      {/* 6. WHY CHOOSE OFFNOT & SERVICES */}
      <section className="bg-slate-50 dark:bg-slate-900/50 border-y border-slate-200 dark:border-slate-800 py-12 sm:py-16">
        <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-6">
            <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-1.5">
              Why Choose OFFNOT ENERGY
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mb-5">
              Trusted Solar Partner in Nigeria
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { Icon: ShieldCheck, title: 'Genuine solar products', desc: 'Verified inverters, lithium & tubular batteries, and monocrystalline solar panels.' },
                { Icon: Wrench, title: 'Professional installation', desc: 'Trained engineers handling safe DC/AC wiring, earthing, and commissioning.' },
                { Icon: Award, title: 'Competitive pricing', desc: 'Direct wholesale and retail pricing across active OFFNOT ENERGY branches.' },
                { Icon: HeadphonesIcon, title: 'Reliable support', desc: `Dedicated service line (${supportPhone}) and maintenance team.` },
                { Icon: Clock, title: 'Weekly & monthly plans', desc: 'Flexible weekly (1–52w) and monthly (1–12m) instalments.' },
                { Icon: Users, title: 'Experienced technical team', desc: 'Accurate load sizing and consultation before installation.' },
              ].map(({ Icon, title, desc }) => (
                <div key={title} className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                  <Icon className="w-5 h-5 text-emerald-700 dark:text-emerald-400 mb-2" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mb-1">{title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6">
            <p className="text-xs font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase mb-1.5">
              Our Services
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white mb-5">
              End-to-End Solar Supply &amp; Engineering
            </h2>
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
              <ul className="space-y-3">
                {SERVICES_LIST.map((service) => (
                  <li key={service} className="flex items-start gap-3 text-sm text-slate-700 dark:text-slate-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <span>{service}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('services')}
                  className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                >
                  Request Consultation
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('contact')}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Visit Branches
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7. VERIFIED CUSTOMER REVIEWS (hidden cleanly when zero published reviews exist) */}
      {publishedReviews.length > 0 && (
        <section className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-12 sm:py-16">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6">
            <div>
              <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-1">
                Customer Feedback
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Verified Customer Reviews
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('account')}
              className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
            >
              Submit Review from My Account
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {publishedReviews.slice(0, 6).map((rev) => (
              <div key={rev.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
                <div className="flex items-center gap-1 text-amber-500 mb-3">
                  {Array.from({ length: Math.min(5, Math.max(1, rev.rating)) }).map((_, idx) => (
                    <Star key={idx} className="w-4 h-4 fill-current" />
                  ))}
                </div>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed mb-4">“{rev.quote}”</p>
                <div className="text-xs text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-3">
                  <p className="font-bold text-slate-900 dark:text-slate-100">{rev.customerName}</p>
                  <p>
                    {rev.location} · {rev.packageOrProduct}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 8. FAQ & BRANCH LOCATOR */}
      <section className="bg-slate-50 dark:bg-slate-900/50 border-t border-slate-200 dark:border-slate-800 py-12 sm:py-16">
        <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 space-y-12">
          <div>
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
              <div>
                <p className="text-xs font-bold tracking-wider text-orange-600 dark:text-orange-400 uppercase mb-1">
                  Answers &amp; Policies
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                  Frequently Asked Questions
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('policies', 'faq')}
                className="text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                All Policies &amp; Terms
              </button>
            </div>

            <div className="space-y-3">
              {homeFaqs.map((faq, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div
                    key={faq.q}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-5 py-4 text-left flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{faq.q}</span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                      )}
                    </button>
                    {isOpen && (
                      <div className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
                        {faq.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-5">
              <p className="text-xs font-bold tracking-wider text-emerald-700 dark:text-emerald-400 uppercase mb-1">
                Visit Our Offices
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                OFFNOT ENERGY Branches
              </h2>
            </div>
            <BranchMap />
          </div>
        </div>
      </section>
    </div>
  );
}
