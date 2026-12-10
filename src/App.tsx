import React, { useEffect, useRef, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { CheckCircle2, ExternalLink, MessageCircle } from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { BannerSlideshow } from './components/BannerSlideshow';
import { CartDrawer } from './components/CartDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getGoogleMapsApiKey, subscribeSupabaseConfig } from './lib/supabase';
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
import { auth, db } from './firebase';
import { AboutPage } from './pages/AboutPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AuthPage } from './pages/AuthPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { ContactPage } from './pages/ContactPage';
import { CustomerDashboardPage } from './pages/CustomerDashboardPage';
import { HomePage } from './pages/HomePage';
import { HowItWorksPage } from './pages/HowItWorksPage';
import { PackageDetailPage } from './pages/PackageDetailPage';
import { PackagesPage } from './pages/PackagesPage';
import { PoliciesPage } from './pages/PoliciesPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { ServicesPage } from './pages/ServicesPage';
import { ShopPage } from './pages/ShopPage';
import { WishlistPage } from './pages/WishlistPage';
import type {
  AccountPricingType,
  FlashSale,
  InstalmentScheduleItem,
  Order,
  PageRoute,
  Product,
  ProductCategory,
  SolarPackage,
} from './types';
import { formatNgn, INSTALLER_WHATSAPP_GROUP_URL } from './utils/instalments';
import {
  sanitizeAssetImageUrl,
  sanitizePhone,
  sanitizeSingleLine,
} from './utils/sanitize';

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
  const params = new URLSearchParams(window.location.search);
  let stored: Partial<SavedNavState> = {};
  try {
    const raw = sessionStorage.getItem(NAV_STATE_STORAGE_KEY);
    if (raw) stored = JSON.parse(raw) as Partial<SavedNavState>;
  } catch {
    // ignore storage read error
  }
  const urlRoute = params.get('route') as PageRoute | null;
  const candidateRoute =
    urlRoute && VALID_ROUTES.includes(urlRoute)
      ? urlRoute
      : stored.route && VALID_ROUTES.includes(stored.route)
        ? stored.route
        : 'home';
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
    needsCustomerOnboarding,
    completeCustomerOnboarding,
    logout,
  } = useAuth();
  const {
    products,
    packages,
    specialPackages,
    activeFlashSales,
    loadingCatalog,
    logoUrl,
    faviconUrl,
    appIconUrl,
    claimFlashSaleSlot,
    logAndSendNotification,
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
  const [onboardAccountType, setOnboardAccountType] = useState<AccountPricingType>('end_user');
  const [onboardJoinedGroup, setOnboardJoinedGroup] = useState(false);
  const [onboardError, setOnboardError] = useState('');
  const [savingOnboard, setSavingOnboard] = useState(false);

  // Persist route & selection across browser reloads (without disturbing Paystack/Flutterwave redirect queries)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const curParams = new URLSearchParams(window.location.search);
    if (
      curParams.has('reference') ||
      curParams.has('trxref') ||
      curParams.has('tx_ref') ||
      curParams.has('transaction_id')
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
    const targetUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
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
  ]);

  useEffect(() => {
    const onPopState = () => {
      isPopNavigationRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const urlRoute = params.get('route') as PageRoute | null;
      const nextRoute = urlRoute && VALID_ROUTES.includes(urlRoute) ? urlRoute : 'home';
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

  // Sync live Firestore product/package edits into cart & active package selection immediately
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

  // Dynamically sync Super-Admin-configured website favicon, standalone app icon, and OE Pay-Small Web Manifest
  useEffect(() => {
    const safeFavicon = sanitizeAssetImageUrl(faviconUrl);
    if (safeFavicon) {
      const fav = document.getElementById('app-favicon') as HTMLLinkElement | null;
      if (fav) fav.href = safeFavicon;
    }
    const resolvedAppleIcon = sanitizeAssetImageUrl(appIconUrl || faviconUrl);
    if (resolvedAppleIcon) {
      const apple = document.getElementById('app-apple-icon') as HTMLLinkElement | null;
      if (apple) apple.href = resolvedAppleIcon;
    }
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

  // Pre-fill onboarding modal defaults from profile
  useEffect(() => {
    if (!profile) return;
    setOnboardName((prev) => prev || profile.displayName || user?.displayName || '');
    setOnboardPhone((prev) => prev || profile.phone || '');
    setOnboardAccountType(profile.accountType === 'installer' ? 'installer' : 'end_user');
    setOnboardJoinedGroup(Boolean(profile.installerNetworkJoined));
  }, [profile, user]);

  // Google Maps Case A Quota Banner Listener
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Paystack & Flutterwave Redirect Callback Verification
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
          const idToken = await user.getIdToken();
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

          if (data.supabaseProcessed) {
            window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
            setPaymentToast(
              `Payment verified (${data.receiptNumber || pskReference}). Order ${pending.orderNumber} updated.`
            );
            setRoute('account');
            return;
          }

          if (!auth.currentUser) {
            window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
            setPaymentToast(
              `Paystack payment verified (Ref: ${pskReference}). View your receipt in My Account.`
            );
            setRoute('account');
            return;
          }

          const orderRef = doc(db, 'orders', pending.orderId);
          const orderSnap = await getDoc(orderRef);
          if (!orderSnap.exists()) return;
          const order = orderSnap.data() as Order;

          const paidAmt = Math.round(data.amountNgn || pending.amountNgn);
          const payId = `pay_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const receiptNumber = `RCP-${String(Date.now()).slice(-7)}`;

          await setDoc(doc(db, 'payments', payId), {
            id: payId,
            receiptNumber,
            reference: pskReference,
            orderId: order.id,
            orderNumber: order.orderNumber,
            userId: user.uid,
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            amountNgn: paidAmt,
            method: 'paystack',
            channel: data.channel || 'Paystack Online',
            status: 'VERIFIED',
            instalmentNumber: pending.instalmentNumber || 1,
            notes: 'Server-verified Paystack payment',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const totalNgn = Math.round(order.totalAmountNgn || 0);
          const newPaid = Math.min(totalNgn, Math.round(order.amountPaidNgn || 0) + paidAmt);
          const newOutstanding = Math.max(0, totalNgn - newPaid);
          const fullyPaid = newOutstanding === 0;

          let remainingCovered = newPaid;
          const updatedSchedule: InstalmentScheduleItem[] | undefined = order.schedule?.map((item) => {
            if (remainingCovered >= item.amountNgn) {
              remainingCovered -= item.amountNgn;
              return {
                ...item,
                status: 'PAID',
                paidAt: item.paidAt || new Date().toISOString().split('T')[0],
                paymentReference: item.paymentReference || pskReference,
              };
            }
            return item;
          });

          const nextPending = updatedSchedule?.find((s) => s.status !== 'PAID');
          const nextDueDate = fullyPaid ? '' : nextPending?.dueDate || order.nextPaymentDueDate || '';

          await updateDoc(orderRef, {
            amountPaidNgn: newPaid,
            outstandingBalanceNgn: newOutstanding,
            paymentStatus: fullyPaid ? 'FULLY_PAID' : 'PARTIALLY_PAID',
            orderStatus: fullyPaid ? 'FULLY_PAID_AWAITING_DELIVERY' : 'IN_INSTALMENT',
            ...(updatedSchedule ? { schedule: updatedSchedule } : {}),
            nextPaymentDueDate: nextDueDate,
            updatedAt: serverTimestamp(),
          });

          if (order.flashSaleId) {
            await claimFlashSaleSlot(order.flashSaleId, user.uid);
          }

          await logAndSendNotification({
            userId: user.uid,
            recipientEmail: order.customerEmail,
            recipientPhone: order.customerPhone,
            type: fullyPaid ? 'FULL_PAYMENT_COMPLETED' : 'PAYMENT_VERIFIED',
            title: `Payment Confirmed (${receiptNumber})`,
            message: fullyPaid
              ? `Your Paystack payment of ${formatNgn(paidAmt)} is verified. Order ${order.orderNumber} is now FULLY PAID – AWAITING DELIVERY.`
              : `Your Paystack instalment payment of ${formatNgn(paidAmt)} is verified. Remaining balance: ${formatNgn(newOutstanding)}.`,
            orderId: order.id,
          });

          setPaymentToast(
            `Payment verified (${receiptNumber}). Order ${order.orderNumber} updated.`
          );
          setRoute('account');
        } catch (err) {
          setPaymentToast(err instanceof Error ? err.message : 'Payment verification error.');
        }
      })();
      return;
    }

    // 2. Check Flutterwave return (?status=...&tx_ref=...&transaction_id=...)
    const flwTxRef = params.get('tx_ref');
    const flwStatus = params.get('status');
    const flwTransactionId = params.get('transaction_id');
    if (flwTxRef || flwTransactionId) {
      const pendingRaw = sessionStorage.getItem('offnot_pending_flutterwave');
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
        sessionStorage.removeItem('offnot_pending_flutterwave');
        return;
      }

      sessionStorage.removeItem('offnot_pending_flutterwave');
      window.history.replaceState({}, document.title, window.location.pathname);

      if (flwStatus === 'cancelled' || !flwTransactionId) {
        setPaymentToast('Flutterwave checkout was cancelled. You can retry payment anytime from My Account.');
        setRoute('account');
        return;
      }

      (async () => {
        try {
          const idToken = await user.getIdToken();
          const res = await fetch('/api/payments/flutterwave/verify', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              transactionId: flwTransactionId,
              expectedAmountNgn: pending.amountNgn,
            }),
          });
          const data = (await res.json()) as {
            verified?: boolean;
            reference?: string;
            amountNgn?: number;
            channel?: string;
            message?: string;
          };

          if (!res.ok || !data.verified) {
            setPaymentToast(data.message || 'Unable to verify Flutterwave transaction.');
            setRoute('account');
            return;
          }

          if (!auth.currentUser) {
            window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
            setPaymentToast(
              `Flutterwave payment verified (Ref: ${data.reference || flwTxRef || flwTransactionId}). View your order in My Account.`
            );
            setRoute('account');
            return;
          }

          const orderRef = doc(db, 'orders', pending.orderId);
          const orderSnap = await getDoc(orderRef);
          if (!orderSnap.exists()) return;
          const order = orderSnap.data() as Order;

          const paidAmt = Math.round(data.amountNgn || pending.amountNgn);
          const flwRef = data.reference || flwTxRef || String(flwTransactionId);
          const payId = `pay_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
          const receiptNumber = `RCP-${String(Date.now()).slice(-7)}`;

          await setDoc(doc(db, 'payments', payId), {
            id: payId,
            receiptNumber,
            reference: flwRef.slice(0, 120),
            orderId: order.id,
            orderNumber: order.orderNumber,
            userId: user.uid,
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            amountNgn: paidAmt,
            method: 'flutterwave',
            channel: data.channel || 'Flutterwave Online',
            status: 'VERIFIED',
            instalmentNumber: pending.instalmentNumber || 1,
            notes: 'Server-verified Flutterwave payment',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const totalNgn = Math.round(order.totalAmountNgn || 0);
          const newPaid = Math.min(totalNgn, Math.round(order.amountPaidNgn || 0) + paidAmt);
          const newOutstanding = Math.max(0, totalNgn - newPaid);
          const fullyPaid = newOutstanding === 0;

          let remainingCovered = newPaid;
          const updatedSchedule: InstalmentScheduleItem[] | undefined = order.schedule?.map((item) => {
            if (remainingCovered >= item.amountNgn) {
              remainingCovered -= item.amountNgn;
              return {
                ...item,
                status: 'PAID',
                paidAt: item.paidAt || new Date().toISOString().split('T')[0],
                paymentReference: item.paymentReference || flwRef,
              };
            }
            return item;
          });

          const nextPending = updatedSchedule?.find((s) => s.status !== 'PAID');
          const nextDueDate = fullyPaid ? '' : nextPending?.dueDate || order.nextPaymentDueDate || '';

          await updateDoc(orderRef, {
            amountPaidNgn: newPaid,
            outstandingBalanceNgn: newOutstanding,
            paymentStatus: fullyPaid ? 'FULLY_PAID' : 'PARTIALLY_PAID',
            orderStatus: fullyPaid ? 'FULLY_PAID_AWAITING_DELIVERY' : 'IN_INSTALMENT',
            ...(updatedSchedule ? { schedule: updatedSchedule } : {}),
            nextPaymentDueDate: nextDueDate,
            updatedAt: serverTimestamp(),
          });

          if (order.flashSaleId) {
            await claimFlashSaleSlot(order.flashSaleId, user.uid);
          }

          await logAndSendNotification({
            userId: user.uid,
            recipientEmail: order.customerEmail,
            recipientPhone: order.customerPhone,
            type: fullyPaid ? 'FULL_PAYMENT_COMPLETED' : 'PAYMENT_VERIFIED',
            title: `Payment Confirmed (${receiptNumber})`,
            message: fullyPaid
              ? `Your Flutterwave payment of ${formatNgn(paidAmt)} is verified. Order ${order.orderNumber} is now FULLY PAID – AWAITING DELIVERY.`
              : `Your Flutterwave instalment payment of ${formatNgn(paidAmt)} is verified. Remaining balance: ${formatNgn(newOutstanding)}.`,
            orderId: order.id,
          });

          setPaymentToast(
            `Payment verified (${receiptNumber}). Order ${order.orderNumber} updated.`
          );
          setRoute('account');
        } catch (err) {
          setPaymentToast(err instanceof Error ? err.message : 'Flutterwave verification error.');
        }
      })();
    }
  }, [authReady, user]);

  const handleNavigate = (nextRoute: PageRoute, section?: string) => {
    if (nextRoute === 'admin' && (!user || !isStaff)) {
      setRoute(user ? 'account' : 'home');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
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

  return (
    <div
      className={`min-h-screen flex flex-col bg-white text-slate-900 dark:bg-slate-950 dark:text-slate-100 overflow-x-clip ${
        hasMobileBottomBar ? 'pb-14 md:pb-0' : ''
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
            <div className="max-w-md mx-auto px-4 py-16 text-center">
              <div className="w-8 h-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-600 dark:text-slate-400">Loading solar product...</p>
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
            <div className="max-w-md mx-auto px-4 py-16 text-center">
              <div className="w-8 h-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin mx-auto mb-3" />
              <p className="text-sm text-slate-600 dark:text-slate-400">Loading solar package...</p>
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
          <div className="max-w-md mx-auto px-4 py-16 text-center">
            <div className="w-8 h-8 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin mx-auto mb-3" />
            <p className="text-sm text-slate-600 dark:text-slate-400">Loading page...</p>
          </div>
        )}
        {route === 'admin' && authReady && user && isStaff && (
          <AdminDashboardPage onNavigate={handleNavigate} />
        )}
      </main>

      <Footer currentRoute={route} onNavigate={handleNavigate} />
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

      {/* Mandatory Customer WhatsApp & Installer Network Onboarding Modal */}
      {needsCustomerOnboarding && profile && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setOnboardError('');
              const cleanedPhone = sanitizePhone(onboardPhone);
              const cleanedName = sanitizeSingleLine(onboardName, 120);
              if (cleanedPhone.replace(/\D/g, '').length < 10) {
                setOnboardError(
                  'Please enter a valid WhatsApp number (at least 10 digits) so OFFNOT ENERGY staff can follow up on you.'
                );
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
                await completeCustomerOnboarding({
                  displayName:
                    cleanedName ||
                    sanitizeSingleLine(profile.displayName, 120) ||
                    sanitizeSingleLine(user?.displayName, 120) ||
                    user?.email?.split('@')[0] ||
                    'OFFNOT Customer',
                  phone: cleanedPhone,
                  accountType: onboardAccountType,
                  installerNetworkJoined:
                    onboardAccountType === 'installer' ? onboardJoinedGroup : false,
                });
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
  const [mapsApiKey, setMapsApiKey] = useState(() => getGoogleMapsApiKey());

  useEffect(() => {
    setMapsApiKey(getGoogleMapsApiKey());
    return subscribeSupabaseConfig(() => {
      setMapsApiKey(getGoogleMapsApiKey());
    });
  }, []);

  const content = (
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

  if (mapsApiKey) {
    return (
      <APIProvider
        apiKey={mapsApiKey}
        language="en"
        region="NG"
        libraries={['places', 'marker']}
        onError={(err) => console.warn('Google Maps script notice:', err)}
      >
        {content}
      </APIProvider>
    );
  }

  return content;
}
