import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, MessageCircle } from 'lucide-react';
import { BannerSlideshow } from './components/BannerSlideshow';
import { CartDrawer } from './components/CartDrawer';
import { CatalogConnectionNotice } from './components/CatalogConnectionNotice';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FlashSaleModal } from './components/FlashSaleModal';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { MobileBottomNav } from './components/MobileBottomNav';
import { OfflineIndicator } from './components/OfflineIndicator';
import { WhatsAppWidget } from './components/WhatsAppWidget';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider, useCart } from './context/CartContext';
import { StoreProvider, useStore } from './context/StoreContext';
import { ThemeProvider } from './context/ThemeContext';
import { AuthPage } from './pages/AuthPage';
import { HomePage } from './pages/HomePage';
import { PackageDetailPage } from './pages/PackageDetailPage';
import { PackagesPage } from './pages/PackagesPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ShopPage } from './pages/ShopPage';
import { WaitlistLandingPage } from './pages/WaitlistLandingPage';

function isDynamicImportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('error loading dynamically imported module') ||
    msg.includes('Unable to preload CSS')
  );
}

function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const delays = [350, 850];
    let lastError: unknown;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportError(err) || attempt === delays.length) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }

    if (
      isDynamicImportError(lastError) &&
      typeof window !== 'undefined' &&
      (typeof navigator === 'undefined' || navigator.onLine !== false)
    ) {
      try {
        const key = 'offnot_chunk_reload_at_v1';
        const lastReload = Number(sessionStorage.getItem(key) || '0');
        if (Date.now() - lastReload >= 15_000) {
          sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return new Promise<{ default: T }>(() => {});
        }
      } catch {
        // Fallback to ErrorBoundary below
      }
    }

    throw lastError;
  });
}

const AboutPage = lazyWithRetry(() =>
  import('./pages/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const AdminDashboardPage = lazyWithRetry(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const CheckoutPage = lazyWithRetry(() =>
  import('./pages/CheckoutPage').then((m) => ({ default: m.CheckoutPage }))
);
const ContactPage = lazyWithRetry(() =>
  import('./pages/ContactPage').then((m) => ({ default: m.ContactPage }))
);
const CustomerDashboardPage = lazyWithRetry(() =>
  import('./pages/CustomerDashboardPage').then((m) => ({ default: m.CustomerDashboardPage }))
);
const HowItWorksPage = lazyWithRetry(() =>
  import('./pages/HowItWorksPage').then((m) => ({ default: m.HowItWorksPage }))
);
const PoliciesPage = lazyWithRetry(() =>
  import('./pages/PoliciesPage').then((m) => ({ default: m.PoliciesPage }))
);
const ServicesPage = lazyWithRetry(() =>
  import('./pages/ServicesPage').then((m) => ({ default: m.ServicesPage }))
);
const WishlistPage = lazyWithRetry(() =>
  import('./pages/WishlistPage').then((m) => ({ default: m.WishlistPage }))
);
import type {
  AccountPricingType,
  FlashSale,
  PageRoute,
  Product,
  ProductCategory,
  SolarPackage,
} from './types';
import { INSTALLER_WHATSAPP_GROUP_URL } from './utils/instalments';
import { DEFAULT_LOGO_URL } from './utils/seedData';
import {
  isOfficialStaffEmail,
  isReservedRoleDisplayName,
  isSuperAdminEmail,
} from './shared/staffIdentity';
import {
  sanitizeAssetImageUrl,
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
} from './utils/sanitize';
import {
  captureReferralCodeFromUrl,
  normalizeClientReferralCode,
  setStoredReferralCode,
} from './utils/referralStorage';
import { applyRouteSeoMetadata, PUBLIC_PATH_TO_ROUTE } from './utils/seo';

const VALID_ROUTES: PageRoute[] = [
  'home',
  'shop',
  'product-detail',
  'packages',
  'package-detail',
  'wishlist',
  'how-it-works',
  'services',
  'about',
  'contact',
  'policies',
  'checkout',
  'auth',
  'account',
  'admin',
];

const NAV_STATE_STORAGE_KEY = 'offnot_nav_state_v1';

interface SavedNavState {
  route: PageRoute;
  pkg: string | null;
  prod: string | null;
  cat: 'ALL' | ProductCategory;
  q: string;
  dur: number;
  policy: string;
}

function resolveRouteFromLocation(): PageRoute | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const hash = window.location.hash || '';
  if (
    params.get('type') === 'recovery' ||
    hash.includes('type=recovery') ||
    params.has('error_description') ||
    hash.includes('error_description=')
  ) {
    return 'auth';
  }
  const urlRoute = params.get('route') as PageRoute | null;
  if (urlRoute && VALID_ROUTES.includes(urlRoute)) {
    return urlRoute;
  }
  const cleanPath = window.location.pathname.replace(/\/+$/, '') || '/';
  return PUBLIC_PATH_TO_ROUTE[cleanPath] || null;
}

function readInitialNavState(): SavedNavState {
  const fallback: SavedNavState = {
    route: 'home',
    pkg: null,
    prod: null,
    cat: 'ALL',
    q: '',
    dur: 5,
    policy: 'instalment',
  };
  if (typeof window === 'undefined') return fallback;
  captureReferralCodeFromUrl();
  const params = new URLSearchParams(window.location.search);
  let stored: Partial<SavedNavState> = {};
  try {
    const raw = sessionStorage.getItem(NAV_STATE_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as Partial<SavedNavState>;
  } catch {
    // ignore storage read error
  }
  const locationRoute = resolveRouteFromLocation();
  const candidateRoute =
    locationRoute ||
    (stored.route && VALID_ROUTES.includes(stored.route) ? stored.route : 'home');
  const durParam = Number(params.get('dur') || stored.dur || 5);
  return {
    route: candidateRoute,
    pkg: params.get('pkg') ?? stored.pkg ?? null,
    prod: params.get('prod') ?? stored.prod ?? null,
    cat: ((params.get('cat') as 'ALL' | ProductCategory | null) ?? stored.cat ?? 'ALL'),
    q: params.get('q') ?? stored.q ?? '',
    dur: Number.isFinite(durParam) && durParam >= 1 ? durParam : 5,
    policy: params.get('policy') ?? stored.policy ?? 'instalment',
  };
}

function AppShell() {
  const {
    user,
    profile,
    isStaff,
    authReady,
    staffLoading,
    staffLookupFailed,
    refreshAuthContext,
    needsCustomerOnboarding,
    completeCustomerOnboarding,
    passwordRecoveryMode,
    logout,
  } = useAuth();
  const {
    products,
    packages,
    specialPackages,
    activeFlashSales,
    storeSettings,
    loadingCatalog,
    loadingLaunchState,
    initialStoreReady,
    catalogError,
    logoUrl,
    faviconUrl,
    appIconUrl,
  } = useStore();
  const {
    reconcileWithCatalog,
    addToCart,
    setPackageSelection,
    setCheckoutMode,
    setActiveFlashSale,
    setDrawerOpen,
  } = useCart();

  const [initialNav] = useState<SavedNavState>(() => readInitialNavState());
  const [route, setRoute] = useState<PageRoute>(initialNav.route);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(initialNav.pkg);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(initialNav.prod);
  const [productBackRoute, setProductBackRoute] = useState<PageRoute>('shop');
  const [packageBackRoute, setPackageBackRoute] = useState<PageRoute>('packages');
  const isPopNavigationRef = useRef(false);
  const hasMountedHistoryRef = useRef(false);
  const [shopCategoryFilter, setShopCategoryFilter] = useState<'ALL' | ProductCategory>(
    initialNav.cat
  );
  const [shopSearchQuery, setShopSearchQuery] = useState<string>(initialNav.q);
  const [selectedDuration, setSelectedDuration] = useState<number>(initialNav.dur);
  const [policyTab, setPolicyTab] = useState<string>(initialNav.policy);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [paymentToast, setPaymentToast] = useState<string | null>(null);
  const [dismissedFlashSaleIds, setDismissedFlashSaleIds] = useState<string[]>(() => {
    try {
      const raw = sessionStorage.getItem('offnot_dismissed_flash_sales_v1');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  // Customer WhatsApp & Installer Network onboarding completion state
  const [onboardName, setOnboardName] = useState('');
  const [onboardPhone, setOnboardPhone] = useState('');
  const [onboardEmail, setOnboardEmail] = useState('');
  const [onboardAccountType, setOnboardAccountType] = useState<AccountPricingType>('end_user');
  const [onboardJoinedGroup, setOnboardJoinedGroup] = useState(false);
  const [onboardReferralCode, setOnboardReferralCode] = useState(() => captureReferralCodeFromUrl());
  const [onboardError, setOnboardError] = useState('');
  const [onboardSuccess, setOnboardSuccess] = useState('');
  const [savingOnboard, setSavingOnboard] = useState(false);
  const [bootSplashExpired, setBootSplashExpired] = useState(false);

  // Persist route & selection across browser reloads (without disturbing Paystack or auth recovery URLs)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const curParams = new URLSearchParams(window.location.search);
    const hash = window.location.hash || '';
    if (
      curParams.has('reference') ||
      curParams.has('trxref') ||
      curParams.has('tx_ref') ||
      curParams.has('transaction_id') ||
      curParams.get('type') === 'recovery' ||
      curParams.has('code') ||
      curParams.has('token_hash') ||
      curParams.has('error_description') ||
      hash.includes('type=recovery') ||
      hash.includes('access_token=') ||
      hash.includes('error_description=') ||
      passwordRecoveryMode
    ) {
      return;
    }

    try {
      sessionStorage.setItem(
        NAV_STATE_STORAGE_KEY,
        JSON.stringify({
          route,
          pkg: selectedPackageId,
          prod: selectedProductId,
          cat: shopCategoryFilter,
          q: shopSearchQuery,
          dur: selectedDuration,
          policy: policyTab,
        })
      );
    } catch {
      // ignore storage failure
    }

    const nextParams = new URLSearchParams();
    if (route !== 'home') nextParams.set('route', route);
    if (route === 'package-detail' && selectedPackageId) {
      nextParams.set('pkg', selectedPackageId);
      nextParams.set('dur', String(selectedDuration));
    }
    if (route === 'product-detail' && selectedProductId) {
      nextParams.set('prod', selectedProductId);
    }
    if (route === 'shop') {
      if (shopCategoryFilter !== 'ALL') nextParams.set('cat', shopCategoryFilter);
      if (shopSearchQuery) nextParams.set('q', shopSearchQuery);
    }
    if (route === 'policies' && policyTab) {
      nextParams.set('policy', policyTab);
    }
    const existingView = curParams.get('view');
    if (route === 'account' && existingView) {
      nextParams.set('view', existingView);
    }
    const qs = nextParams.toString();
    const targetUrl = qs ? `/?${qs}` : '/';
    if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
      if (!hasMountedHistoryRef.current || isPopNavigationRef.current) {
        window.history.replaceState({}, document.title, targetUrl);
      } else {
        window.history.pushState({}, document.title, targetUrl);
      }
    }
    hasMountedHistoryRef.current = true;
    isPopNavigationRef.current = false;
  }, [
    route,
    selectedPackageId,
    selectedProductId,
    shopCategoryFilter,
    shopSearchQuery,
    selectedDuration,
    policyTab,
    passwordRecoveryMode,
  ]);

  // Always show the Set New Password screen when a password recovery session is active
  useEffect(() => {
    if (passwordRecoveryMode && route !== 'auth') {
      setRoute('auth');
    }
  }, [passwordRecoveryMode, route]);

  useEffect(() => {
    const onPopState = () => {
      isPopNavigationRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const nextRoute = resolveRouteFromLocation() || 'home';
      const durVal = Number(params.get('dur') || 4);
      setRoute(nextRoute);
      setSelectedPackageId(params.get('pkg'));
      setSelectedProductId(params.get('prod'));
      setShopCategoryFilter((params.get('cat') as 'ALL' | ProductCategory | null) ?? 'ALL');
      setShopSearchQuery(params.get('q') ?? '');
      setSelectedDuration(Number.isFinite(durVal) && durVal >= 0 ? durVal : 4);
      setPolicyTab(params.get('policy') ?? 'instalment');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Sync live catalog edits into cart & active package selection immediately
  useEffect(() => {
    reconcileWithCatalog(products, packages);
  }, [products, packages, reconcileWithCatalog]);

  // Hide admin route cleanly when visitor is unauthenticated or not active staff
  useEffect(() => {
    if (!authReady || staffLoading) return;
    if (route === 'admin' && (!user || !isStaff)) {
      const fallbackRoute: PageRoute = user ? 'account' : 'home';
      setRoute(fallbackRoute);
      try {
        sessionStorage.removeItem(NAV_STATE_STORAGE_KEY);
      } catch {
        // ignore storage cleanup error
      }
    }
  }, [authReady, staffLoading, route, user, isStaff]);

  // Dynamically sync Super-Admin-configured website favicon & Apple icon while preserving clean standard icon defaults
  useEffect(() => {
    const rawFavicon = sanitizeAssetImageUrl(faviconUrl);
    const effectiveFavicon =
      !rawFavicon ||
      rawFavicon === '/assets/offnot-favicon.png' ||
      rawFavicon === '/favicon-96x96.png'
        ? '/favicon-96x96.png'
        : rawFavicon;
    const fav = document.getElementById('app-favicon') as HTMLLinkElement | null;
    if (fav) fav.href = effectiveFavicon;

    const rawApple = sanitizeAssetImageUrl(appIconUrl);
    const effectiveApple =
      !rawApple ||
      rawApple === '/assets/offnot-app-icon.png' ||
      rawApple === '/apple-touch-icon.png'
        ? '/apple-touch-icon.png'
        : rawApple;
    const apple = document.getElementById('app-apple-icon') as HTMLLinkElement | null;
    if (apple) apple.href = effectiveApple;
  }, [faviconUrl, appIconUrl]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof Blob === 'undefined') return;
    const rawIcon = sanitizeAssetImageUrl(appIconUrl, '/pwa-512x512.png');
    const absoluteIconUrl = rawIcon.startsWith('data:')
      ? rawIcon
      : new URL(rawIcon, window.location.origin).href;
    const isCustomAppIcon = Boolean(
      rawIcon &&
        rawIcon !== '/pwa-512x512.png' &&
        rawIcon !== `${window.location.origin}/pwa-512x512.png`
    );

    const manifestPayload = {
      id: '/',
      name: 'OE Pay-Small',
      short_name: 'OE Pay-Small',
      description:
        'Reliable solar inverters, lithium & tubular batteries, and complete solar packages with weekly & monthly instalment plans.',
      theme_color: '#047857',
      background_color: '#ffffff',
      display: 'standalone',
      display_override: ['standalone', 'minimal-ui'],
      prefer_related_applications: false,
      orientation: 'portrait-primary',
      scope: `${window.location.origin}/`,
      start_url: `${window.location.origin}/`,
      categories: ['shopping', 'utilities', 'business'],
      icons: isCustomAppIcon
        ? [
            {
              src: absoluteIconUrl,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: absoluteIconUrl,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: new URL('/pwa-maskable-512x512.png', window.location.origin).href,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ]
        : [
            {
              src: new URL('/pwa-192x192.png', window.location.origin).href,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: new URL('/pwa-512x512.png', window.location.origin).href,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: new URL('/pwa-maskable-512x512.png', window.location.origin).href,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
    };

    const blob = new Blob([JSON.stringify(manifestPayload)], {
      type: 'application/manifest+json',
    });
    const manifestUrl = URL.createObjectURL(blob);
    let manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
    if (!manifestLink) {
      manifestLink = document.createElement('link');
      manifestLink.rel = 'manifest';
      document.head.appendChild(manifestLink);
    }
    manifestLink.href = manifestUrl;

    return () => {
      URL.revokeObjectURL(manifestUrl);
    };
  }, [appIconUrl]);

  // Pre-fill onboarding modal defaults from profile (strictly excluding reserved role titles)
  useEffect(() => {
    if (!profile) return;
    const rawCandidate = sanitizeSingleLine(profile.displayName || user?.displayName || '', 120);
    const safeCandidate = isReservedRoleDisplayName(rawCandidate) ? '' : rawCandidate;
    setOnboardName((prev) => prev || safeCandidate);
    setOnboardPhone((prev) => prev || profile.phone || '');
    setOnboardEmail((prev) => prev || profile.email || '');
    setOnboardAccountType(profile.accountType === 'installer' ? 'installer' : 'end_user');
    setOnboardJoinedGroup(Boolean(profile.installerNetworkJoined));
  }, [profile, user]);

  // Google Maps Case A Quota Banner Listener
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Paystack Redirect Callback Verification
  useEffect(() => {
    if (!authReady || !user) return;
    const params = new URLSearchParams(window.location.search);

    // 1. Check Paystack return (?reference=... or ?trxref=...)
    const pskReference = params.get('reference') || params.get('trxref');
    if (pskReference) {
      const pendingRaw = sessionStorage.getItem('offnot_pending_paystack');
      if (!pendingRaw) return;

      let pending: {
        orderId: string;
        orderNumber: string;
        amountNgn: number;
        instalmentNumber: number;
      };
      try {
        pending = JSON.parse(pendingRaw);
      } catch {
        sessionStorage.removeItem('offnot_pending_paystack');
        return;
      }

      sessionStorage.removeItem('offnot_pending_paystack');
      window.history.replaceState({}, document.title, window.location.pathname);

      (async () => {
        try {
          const idToken = await user.getAccessToken();
          const res = await fetch('/api/payments/paystack/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              reference: pskReference,
              expectedAmountNgn: pending.amountNgn,
              orderId: pending.orderId,
              instalmentNumber: pending.instalmentNumber || 1,
            }),
          });
          const data = (await res.json()) as {
            verified?: boolean;
            amountNgn?: number;
            channel?: string;
            message?: string;
            supabaseProcessed?: boolean;
            receiptNumber?: string;
          };

          if (!res.ok || !data.verified) {
            setPaymentToast(data.message || 'Unable to verify Paystack transaction.');
            return;
          }

          window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
          setPaymentToast(
            `Payment verified (${data.receiptNumber || pskReference}). Order ${pending.orderNumber} updated.`
          );
          setRoute('account');
        } catch (err) {
          setPaymentToast(err instanceof Error ? err.message : 'Payment verification error.');
        }
      })();
    }
  }, [authReady, user]);

  const handleNavigate = (nextRoute: PageRoute, section?: string) => {
    const storeLive = (storeSettings.storeStatus || 'PRE-LAUNCH') === 'LIVE';
    const knownStaff = Boolean(
      isStaff || (user && (isOfficialStaffEmail(user.email) || isSuperAdminEmail(user.email)))
    );
    if (!storeLive && !knownStaff && nextRoute !== 'auth' && nextRoute !== 'policies') {
      setRoute('home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (nextRoute === 'admin' && (!user || !isStaff)) {
      setRoute(user ? 'account' : 'home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (nextRoute === 'shop' && !section) {
      setShopCategoryFilter('ALL');
      setShopSearchQuery('');
    }
    if (nextRoute === 'policies' && section) {
      setPolicyTab(section);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectPackage = (pkg: SolarPackage, duration = 4) => {
    setSelectedPackageId(pkg.id);
    setPackageBackRoute(
      route === 'home' || route === 'wishlist' ? route : 'packages'
    );
    setSelectedDuration(duration);
    setRoute('package-detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectProduct = (product: Product, backTo?: PageRoute) => {
    setSelectedProductId(product.id);
    setProductBackRoute(
      backTo || (route === 'home' || route === 'wishlist' ? route : 'shop')
    );
    setRoute('product-detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBrowseCategory = (cat: ProductCategory) => {
    setShopCategoryFilter(cat);
    setShopSearchQuery('');
    setRoute('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearchShop = (query: string) => {
    setShopCategoryFilter('ALL');
    setShopSearchQuery(query);
    setRoute('shop');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const allAvailablePackages = [
    ...packages,
    ...specialPackages.filter((sp) => !packages.some((p) => p.id === sp.id)),
  ];
  const activePackage =
    allAvailablePackages.find((p) => p.id === selectedPackageId) || packages[0] || null;
  const activeProduct =
    products.find((p) => p.id === selectedProductId) || products[0] || null;

  const hasMobileBottomBar =
    route !== 'admin' && route !== 'checkout' && route !== 'auth';

  const currentStoreStatus = storeSettings.storeStatus || 'PRE-LAUNCH';
  const isKnownStaffUser = Boolean(
    isStaff || (user && (isOfficialStaffEmail(user.email) || isSuperAdminEmail(user.email)))
  );
  const showLaunchGateForVisitor =
    currentStoreStatus !== 'LIVE' &&
    !isKnownStaffUser &&
    route !== 'auth' &&
    route !== 'admin' &&
    route !== 'policies';

  const shouldWaitForCatalogBoot =
    !loadingLaunchState &&
    (currentStoreStatus === 'LIVE' || isKnownStaffUser) &&
    route !== 'auth' &&
    route !== 'policies' &&
    route !== 'admin';

  const initialBootPending =
    route !== 'auth' &&
    route !== 'policies' &&
    (!authReady ||
      Boolean(user && staffLoading) ||
      loadingLaunchState ||
      (shouldWaitForCatalogBoot && !initialStoreReady));

  // Cap splash cleanly (<= 6s) so slow networks never trap users indefinitely
  useEffect(() => {
    if (!initialBootPending || bootSplashExpired) return;
    const timer = window.setTimeout(() => setBootSplashExpired(true), 6000);
    return () => window.clearTimeout(timer);
  }, [initialBootPending, bootSplashExpired]);

  const showBriefLaunchSplash = initialBootPending && !bootSplashExpired;
  const resolvedBootLogo = sanitizeAssetImageUrl(logoUrl, DEFAULT_LOGO_URL);

  useEffect(() => {
    applyRouteSeoMetadata({
      route,
      isLaunchGateActive: showLaunchGateForVisitor,
      shopCategoryFilter,
      shopSearchQuery,
      activeProduct:
        route === 'product-detail' && selectedProductId
          ? products.find((p) => p.id === selectedProductId) || activeProduct
          : activeProduct,
      activePackage:
        route === 'package-detail' && selectedPackageId
          ? allAvailablePackages.find((p) => p.id === selectedPackageId) || activePackage
          : activePackage,
    });
  }, [
    route,
    showLaunchGateForVisitor,
    shopCategoryFilter,
    shopSearchQuery,
    selectedProductId,
    selectedPackageId,
    activeProduct,
    activePackage,
    products,
    allAvailablePackages,
  ]);

  if (showBriefLaunchSplash) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-white dark:bg-slate-950 px-6 select-none">
        <div
          role="status"
          aria-label="Loading OFFNOT ENERGY"
          className="offnot-boot-wordmark flex flex-col items-center text-center space-y-4 max-w-xs w-full"
        >
          <div className="rounded-2xl overflow-hidden bg-white p-1.5 shadow-sm ring-1 ring-slate-200/80 dark:ring-white/10 inline-flex items-center justify-center">
            <img
              src={resolvedBootLogo}
              alt="OFFNOT ENERGY"
              className="h-14 sm:h-16 w-auto rounded-xl object-contain"
            />
          </div>
          <div>
            <span className="text-3xl sm:text-4xl font-black tracking-tight text-emerald-700 dark:text-emerald-500">
              OFFNOT
            </span>{' '}
            <span className="text-3xl sm:text-4xl font-black tracking-tight text-orange-600 dark:text-orange-500">
              ENERGY
            </span>
          </div>
          <p className="text-[11px] font-bold tracking-widest uppercase text-slate-500 dark:text-slate-400">
            Clean Energy, Stronger Tomorrow
          </p>
          <div className="w-44 mx-auto h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-emerald-700 to-orange-600 offnot-boot-bar" />
          </div>
        </div>
      </div>
    );
  }

  if (showLaunchGateForVisitor) {
    return (
      <>
        <WaitlistLandingPage onNavigate={handleNavigate} />
        <CookieConsentBanner onNavigate={handleNavigate} />
      </>
    );
  }

  if (
    currentStoreStatus !== 'LIVE' &&
    !isKnownStaffUser &&
    route === 'policies'
  ) {
    return (
      <div className="min-h-screen flex flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="bg-slate-950 text-white border-b border-white/10 px-4 sm:px-6 py-3">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
            <p className="text-sm font-extrabold tracking-wide">
              <span className="text-emerald-400">OFFNOT</span>{' '}
              <span className="text-orange-500">ENERGY</span>
            </p>
            <button
              type="button"
              onClick={() => handleNavigate('home')}
              className="px-3.5 py-1.5 rounded-lg border border-white/25 text-xs font-bold text-white hover:bg-white/10 cursor-pointer"
            >
              Back to Waitlist
            </button>
          </div>
        </div>
        <main className="flex-1">
          <Suspense
            fallback={
              <div className="max-w-5xl mx-auto px-4 py-12 space-y-4">
                <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-64 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
              </div>
            }
          >
            <PoliciesPage initialTab={policyTab} />
          </Suspense>
        </main>
        <Footer currentRoute={route} onNavigate={handleNavigate} />
        <CookieConsentBanner onNavigate={handleNavigate} />
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen flex flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100 overflow-x-clip ${
        hasMobileBottomBar ? 'pb-24 md:pb-0' : ''
      }`}
    >
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 dark:bg-amber-950/60 border-b border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 dark:text-amber-100 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {paymentToast && (
        <div className="bg-emerald-900 text-white px-4 py-2.5 text-xs sm:text-sm flex items-center justify-center gap-4">
          <span>{paymentToast}</span>
          <button
            type="button"
            onClick={() => setPaymentToast(null)}
            className="underline font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <OfflineIndicator />
      <Header currentRoute={route} onNavigate={handleNavigate} />
      <BannerSlideshow currentRoute={route} onNavigate={handleNavigate} />

      <main className="flex-1 min-w-0">
        <Suspense
          fallback={
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-4">
              <div className="h-7 w-48 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-72 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
            </div>
          }
        >
          {route === 'home' && (
            <HomePage
              onNavigate={handleNavigate}
              onSelectPackage={handleSelectPackage}
              onSelectProduct={(p) => handleSelectProduct(p, 'home')}
              onBrowseCategory={handleBrowseCategory}
              onSearchShop={handleSearchShop}
            />
          )}
          {route === 'shop' && (
            <ShopPage
              onNavigate={handleNavigate}
              onSelectProduct={(p) => handleSelectProduct(p, 'shop')}
              initialCategory={shopCategoryFilter}
              initialSearch={shopSearchQuery}
            />
          )}
          {route === 'product-detail' &&
            (activeProduct ? (
              <ProductDetailPage
                product={activeProduct}
                onNavigate={handleNavigate}
                onBack={() => handleNavigate(productBackRoute)}
              />
            ) : loadingCatalog ? (
              <div className="max-w-5xl mx-auto px-4 py-12 space-y-4">
                <div className="h-8 w-64 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-80 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
              </div>
            ) : catalogError ? (
              <div className="max-w-lg mx-auto px-4 py-14">
                <CatalogConnectionNotice onBackHome={() => handleNavigate('home')} />
              </div>
            ) : (
              <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
                <p className="text-base font-bold text-slate-900 dark:text-white">
                  Product Not Available
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  The requested solar item could not be loaded. Browse all available products below.
                </p>
                <button
                  type="button"
                  onClick={() => handleNavigate('shop')}
                  className="px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Browse Solar Shop
                </button>
              </div>
            ))}
          {route === 'packages' && <PackagesPage onSelectPackage={handleSelectPackage} />}
          {route === 'package-detail' &&
            (activePackage ? (
              <PackageDetailPage
                pkg={activePackage}
                initialDuration={selectedDuration}
                onNavigate={handleNavigate}
                onBack={() => handleNavigate(packageBackRoute)}
              />
            ) : loadingCatalog ? (
              <div className="max-w-5xl mx-auto px-4 py-12 space-y-4">
                <div className="h-8 w-64 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-80 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
              </div>
            ) : catalogError ? (
              <div className="max-w-lg mx-auto px-4 py-14">
                <CatalogConnectionNotice onBackHome={() => handleNavigate('home')} />
              </div>
            ) : (
              <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
                <p className="text-base font-bold text-slate-900 dark:text-white">
                  Solar Package Not Available
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  The selected solar package could not be loaded. Explore all packages below.
                </p>
                <button
                  type="button"
                  onClick={() => handleNavigate('packages')}
                  className="px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  View Solar Packages
                </button>
              </div>
            ))}
          {route === 'wishlist' && (
            <WishlistPage
              onNavigate={handleNavigate}
              onSelectProduct={(p) => handleSelectProduct(p, 'wishlist')}
              onSelectPackage={handleSelectPackage}
            />
          )}
          {route === 'how-it-works' && <HowItWorksPage onNavigate={handleNavigate} />}
          {route === 'services' && <ServicesPage />}
          {route === 'about' && <AboutPage onNavigate={handleNavigate} />}
          {route === 'contact' && <ContactPage />}
          {route === 'policies' && <PoliciesPage initialTab={policyTab} />}
          {route === 'checkout' && <CheckoutPage onNavigate={handleNavigate} />}
          {route === 'auth' && <AuthPage onNavigate={handleNavigate} />}
          {route === 'account' && (
            <CustomerDashboardPage
              onNavigate={handleNavigate}
              onSelectPackage={handleSelectPackage}
            />
          )}
          {route === 'admin' && (!authReady || (staffLoading && (!user || !isStaff))) && (
            <div className="max-w-5xl mx-auto px-4 py-12 space-y-4">
              <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
              <div className="h-64 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
            </div>
          )}
          {route === 'admin' && authReady && user && isStaff && (
            <AdminDashboardPage onNavigate={handleNavigate} />
          )}
        </Suspense>
      </main>

      <Footer currentRoute={route} onNavigate={handleNavigate} />
      <CookieConsentBanner onNavigate={handleNavigate} />
      <MobileBottomNav currentRoute={route} onNavigate={handleNavigate} />
      <CartDrawer onNavigate={handleNavigate} />
      {route !== 'admin' && <WhatsAppWidget />}

      {/* Super-Admin Flash / Slash Sale Popup Ad shown automatically to logged-in customers */}
      {(() => {
        if (
          !authReady ||
          !user ||
          isStaff ||
          needsCustomerOnboarding ||
          route === 'admin' ||
          route === 'checkout' ||
          route === 'auth'
        ) {
          return null;
        }
        const eligibleSale = activeFlashSales.find(
          (sale) =>
            !dismissedFlashSaleIds.includes(sale.id) &&
            !(sale.claimedUserIds || []).includes(user.uid) &&
            (sale.claimedCount || 0) < (sale.maxBuyers || 1)
        );
        if (!eligibleSale) return null;

        const dismissSale = (saleId: string) => {
          setDismissedFlashSaleIds((prev) => {
            const next = prev.includes(saleId) ? prev : [...prev, saleId];
            try {
              sessionStorage.setItem('offnot_dismissed_flash_sales_v1', JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        };

        const handleClaimAndCheckout = (sale: FlashSale) => {
          dismissSale(sale.id);
          setActiveFlashSale(sale);
          if (sale.targetType === 'package') {
            const pkg = allAvailablePackages.find((p) => p.id === sale.targetId);
            if (pkg) {
              setPackageSelection({
                pkg,
                durationMonths: 1,
                paymentFrequency: 'full',
                durationCount: 1,
              });
              setCheckoutMode('package');
              setRoute('checkout');
              window.scrollTo({ top: 0, behavior: 'smooth' });
              return;
            }
          } else {
            const prod = products.find((p) => p.id === sale.targetId);
            if (prod) {
              addToCart(prod, 1, false);
              setDrawerOpen(false);
              setCheckoutMode('cart');
              setRoute('checkout');
              window.scrollTo({ top: 0, behavior: 'smooth' });
              return;
            }
          }
          handleNavigate(sale.targetType === 'package' ? 'packages' : 'shop');
        };

        const handleViewItem = (sale: FlashSale) => {
          dismissSale(sale.id);
          setActiveFlashSale(sale);
          if (sale.targetType === 'package') {
            const pkg = allAvailablePackages.find((p) => p.id === sale.targetId);
            if (pkg) {
              handleSelectPackage(pkg, 1);
              return;
            }
            handleNavigate('packages');
          } else {
            const prod = products.find((p) => p.id === sale.targetId);
            if (prod) {
              handleSelectProduct(prod, 'account');
              return;
            }
            handleNavigate('shop');
          }
        };

        return (
          <FlashSaleModal
            sale={eligibleSale}
            onClaimAndCheckout={handleClaimAndCheckout}
            onViewItem={handleViewItem}
            onDismiss={() => dismissSale(eligibleSale.id)}
          />
        );
      })()}

      {/* Non-blocking alert if signed-in account lookup had a transient network error */}
      {staffLookupFailed && user && route === 'admin' && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/90 p-3.5 shadow-xl text-xs text-amber-900 dark:text-amber-100 flex items-center justify-between gap-3">
          <span>Unable to verify staff role from server. Check your connection and retry.</span>
          <button
            type="button"
            onClick={() => void refreshAuthContext()}
            className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Mandatory Customer WhatsApp & Installer Network Onboarding Modal */}
      {needsCustomerOnboarding && profile && !isKnownStaffUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (savingOnboard) return;
              setOnboardError('');
              setOnboardSuccess('');
              const cleanedPhone = sanitizePhone(onboardPhone);
              const cleanedName = sanitizeSingleLine(onboardName, 120);
              const cleanedEmail = onboardEmail ? sanitizeEmail(onboardEmail) : '';
              if (!cleanedName || cleanedName.length < 2 || isReservedRoleDisplayName(cleanedName)) {
                setOnboardError('Please enter your real full name (not a staff role title).');
                return;
              }
              if (cleanedPhone.replace(/\D/g, '').length < 10) {
                setOnboardError(
                  'Please enter a valid WhatsApp number (at least 10 digits) so OFFNOT ENERGY staff can follow up on you.'
                );
                return;
              }
              if (onboardEmail.trim() && (!cleanedEmail || !cleanedEmail.includes('@'))) {
                setOnboardError('Please enter a valid email address or leave the email field empty.');
                return;
              }
              if (onboardAccountType === 'installer' && !onboardJoinedGroup) {
                setOnboardError(
                  'Installers/Dealers must join the OFFNOT ENERGY Installer Network WhatsApp group and confirm below to continue.'
                );
                return;
              }
              setSavingOnboard(true);
              try {
                const cleanOnboardRef = normalizeClientReferralCode(onboardReferralCode);
                if (cleanOnboardRef) {
                  try {
                    const refCheck = await fetch('/api/auth/validate-referral-code', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        referralCode: cleanOnboardRef,
                        customerEmail: cleanedEmail || profile?.email || undefined,
                        customerPhone: cleanedPhone,
                      }),
                    });
                    const refJson = (await refCheck.json().catch(() => ({}))) as {
                      valid?: boolean;
                      referralCode?: string;
                    };
                    if (refCheck.ok && refJson.valid === true) {
                      setStoredReferralCode(refJson.referralCode || cleanOnboardRef);
                    } else {
                      setStoredReferralCode('');
                    }
                  } catch {
                    setStoredReferralCode('');
                  }
                } else {
                  setStoredReferralCode('');
                }
                await completeCustomerOnboarding({
                  displayName: cleanedName,
                  phone: cleanedPhone,
                  email: cleanedEmail || undefined,
                  accountType: onboardAccountType,
                  installerNetworkJoined:
                    onboardAccountType === 'installer' ? onboardJoinedGroup : false,
                });
                setOnboardSuccess('Profile saved and verified. Welcome to OFFNOT ENERGY!');
              } catch (err) {
                setOnboardError(
                  err instanceof Error ? err.message : 'Unable to save your onboarding details.'
                );
              } finally {
                setSavingOnboard(false);
              }
            }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
          >
            <div className="text-center">
              <div className="inline-block bg-white rounded-xl p-1.5 mb-2">
                <img
                  src={sanitizeAssetImageUrl(logoUrl, '/assets/offnot-logo.jpg')}
                  alt="OFFNOT ENERGY"
                  className="h-12 w-auto object-contain mx-auto"
                />
              </div>
              <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Complete Your OFFNOT ENERGY Profile
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                Enter your WhatsApp number so our team can follow up on your orders, quotes, and
                solar installations.
              </p>
            </div>

            {onboardError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 p-3 text-xs font-semibold text-red-800 dark:text-red-200">
                {onboardError}
              </div>
            )}

            {onboardSuccess && (
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/60 p-3 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                {onboardSuccess}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Full Name *
              </label>
              <input
                required
                value={onboardName}
                onChange={(e) => setOnboardName(e.target.value)}
                placeholder="Enter your full name"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                WhatsApp Number *
              </label>
              <input
                required
                type="tel"
                minLength={10}
                value={onboardPhone}
                onChange={(e) => setOnboardPhone(e.target.value)}
                placeholder="e.g. 08031234567"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm"
              />
            </div>

            {!profile.email && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Email Address (Optional)
                </label>
                <input
                  type="email"
                  value={onboardEmail}
                  onChange={(e) => setOnboardEmail(e.target.value)}
                  placeholder="you@example.com (optional)"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="onboard-referral-code"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1"
              >
                Referral Code
              </label>
              <input
                id="onboard-referral-code"
                type="text"
                maxLength={32}
                value={onboardReferralCode}
                onChange={(e) => {
                  const val = e.target.value.toUpperCase();
                  setOnboardReferralCode(val);
                  setStoredReferralCode(val);
                }}
                placeholder="Enter 5-character code (e.g. K4M9P)"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-sm font-mono-num uppercase"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Optional — enter a 5-character referral code (or existing OFF-... code) if a staff member or customer referred you.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 dark:text-white">Are you an installer?</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOnboardAccountType('end_user');
                    setOnboardJoinedGroup(false);
                  }}
                  className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                    onboardAccountType === 'end_user'
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  No, Enduser
                </button>
                <button
                  type="button"
                  onClick={() => setOnboardAccountType('installer')}
                  className={`py-2 px-3 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                    onboardAccountType === 'installer'
                      ? 'border-orange-600 bg-orange-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  Yes, Installer/Dealer
                </button>
              </div>
            </div>

            {onboardAccountType === 'installer' && (
              <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-3.5 space-y-2.5 text-xs">
                <p className="font-bold text-orange-950 dark:text-orange-200 flex items-center gap-1.5">
                  <MessageCircle className="w-4 h-4 text-orange-700 dark:text-orange-400 shrink-0" />
                  OFFNOT ENERGY Installer Network (Required)
                </p>
                <p className="text-orange-900 dark:text-orange-200 leading-relaxed">
                  All Installer/Dealer accounts must join the official OFFNOT ENERGY Installer
                  Network WhatsApp group before completing registration.
                </p>
                <a
                  href={INSTALLER_WHATSAPP_GROUP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800"
                >
                  Join OFFNOT ENERGY Installer Network
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <label className="flex items-start gap-2 pt-1 text-orange-950 dark:text-orange-100 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onboardJoinedGroup}
                    onChange={(e) => setOnboardJoinedGroup(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-emerald-700"
                  />
                  <span>I have joined the OFFNOT ENERGY Installer Network WhatsApp group</span>
                </label>
              </div>
            )}

            <button
              type="submit"
              disabled={savingOnboard}
              className="w-full py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {savingOnboard ? 'Saving Details...' : 'Save & Continue'}
            </button>

            <button
              type="button"
              onClick={() => void logout()}
              className="w-full py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white cursor-pointer"
            >
              Sign Out &amp; Switch Account
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <StoreProvider>
            <CartProvider>
              <AppShell />
            </CartProvider>
          </StoreProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
