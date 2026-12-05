import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  handleAuthSnapshotError,
  handleFirestoreError,
  isSigningOutNow,
  OperationType,
} from '../firebase';
import type {
  BannerSlide,
  FeaturedSectionConfig,
  FlashSale,
  GatewayConfig,
  NotificationLog,
  Order,
  PaymentRecord,
  Product,
  RefundRequest,
  Review,
  SolarPackage,
  StoreSetting,
} from '../types';
import {
  DEFAULT_APP_ICON_URL,
  DEFAULT_BANNER_SLIDES,
  DEFAULT_FAVICON_URL,
  DEFAULT_FEATURED_SECTION_IMAGES,
  DEFAULT_LOGO_URL,
  DEFAULT_STORE_SETTINGS,
  LEGACY_DEFAULT_LOGO_URL,
  LEGACY_SLOW_LOGO_URL,
  OFFNOT_PACKAGES,
  OFFNOT_PRODUCTS,
  seedInitialCatalogIfAdmin,
} from '../utils/seedData';
import { idbReadSnapshot, idbWriteSnapshot } from '../utils/fastCache';
import { useAuth } from './AuthContext';

const CACHE_SETTINGS_KEY = 'offnot_cache_settings_v1';
const CACHE_BANNERS_KEY = 'offnot_cache_banners_v1';
const CACHE_PRODUCTS_KEY = 'offnot_cache_products_v1';
const CACHE_PACKAGES_KEY = 'offnot_cache_packages_v1';
const CACHE_FEATURED_KEY = 'offnot_cache_featured_v1';

function readCachedJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeCachedJson(key: string, value: unknown) {
  void idbWriteSnapshot(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    try {
      localStorage.removeItem(key);
    } catch {
      // IndexedDB remains populated even if localStorage hits 5MB quota
    }
  }
}

function normalizeStoreSettings(raw?: Partial<StoreSetting> | null): StoreSetting {
  if (!raw || typeof raw !== 'object') return DEFAULT_STORE_SETTINGS;
  return {
    ...DEFAULT_STORE_SETTINGS,
    ...raw,
    allowedDurations:
      Array.isArray(raw.allowedDurations) && raw.allowedDurations.length > 0
        ? raw.allowedDurations
        : DEFAULT_STORE_SETTINGS.allowedDurations,
    monthlyMarkupPercent:
      typeof raw.monthlyMarkupPercent === 'number'
        ? raw.monthlyMarkupPercent
        : DEFAULT_STORE_SETTINGS.monthlyMarkupPercent,
    weeklyMarkupPercent:
      typeof raw.weeklyMarkupPercent === 'number'
        ? raw.weeklyMarkupPercent
        : DEFAULT_STORE_SETTINGS.weeklyMarkupPercent,
    minProductInstalmentNgn:
      typeof raw.minProductInstalmentNgn === 'number'
        ? raw.minProductInstalmentNgn
        : DEFAULT_STORE_SETTINGS.minProductInstalmentNgn,
    autoPaymentReminders:
      typeof raw.autoPaymentReminders === 'boolean'
        ? raw.autoPaymentReminders
        : DEFAULT_STORE_SETTINGS.autoPaymentReminders,
    reminderDaysBeforeDue:
      typeof raw.reminderDaysBeforeDue === 'number'
        ? raw.reminderDaysBeforeDue
        : DEFAULT_STORE_SETTINGS.reminderDaysBeforeDue,
    paymentReminderTemplate:
      raw.paymentReminderTemplate || DEFAULT_STORE_SETTINGS.paymentReminderTemplate,
    supportPhone: raw.supportPhone || DEFAULT_STORE_SETTINGS.supportPhone,
    supportWhatsApp: raw.supportWhatsApp || DEFAULT_STORE_SETTINGS.supportWhatsApp,
    supportEmail: raw.supportEmail || DEFAULT_STORE_SETTINGS.supportEmail,
    companyTagline: raw.companyTagline || DEFAULT_STORE_SETTINGS.companyTagline,
    socialLinks: Array.isArray(raw.socialLinks)
      ? raw.socialLinks
      : DEFAULT_STORE_SETTINGS.socialLinks,
    branches:
      Array.isArray(raw.branches) && raw.branches.length > 0
        ? raw.branches
        : DEFAULT_STORE_SETTINGS.branches,
    autoWhatsAppWelcome:
      typeof raw.autoWhatsAppWelcome === 'boolean'
        ? raw.autoWhatsAppWelcome
        : DEFAULT_STORE_SETTINGS.autoWhatsAppWelcome,
    whatsAppProvider: raw.whatsAppProvider || DEFAULT_STORE_SETTINGS.whatsAppProvider,
    whatsAppPhoneNumberId:
      raw.whatsAppPhoneNumberId ?? DEFAULT_STORE_SETTINGS.whatsAppPhoneNumberId,
    whatsAppSenderId: raw.whatsAppSenderId || DEFAULT_STORE_SETTINGS.whatsAppSenderId,
    whatsAppWelcomeTemplate:
      raw.whatsAppWelcomeTemplate || DEFAULT_STORE_SETTINGS.whatsAppWelcomeTemplate,
  };
}

interface StoreContextValue {
  products: Product[];
  packages: SolarPackage[];
  specialPackages: SolarPackage[];
  staffSpecialPackages: SolarPackage[];
  storeSettings: StoreSetting;
  logoUrl: string;
  faviconUrl: string;
  appIconUrl: string;
  banners: BannerSlide[];
  activeBanners: BannerSlide[];
  flashSales: FlashSale[];
  activeFlashSales: FlashSale[];
  featuredSectionImages: Record<string, string>;
  reviews: Review[];
  customerOrders: Order[];
  customerPayments: PaymentRecord[];
  customerRefunds: RefundRequest[];
  customerNotifications: NotificationLog[];
  gatewayConfig: GatewayConfig;
  loadingCatalog: boolean;
  loadingSettings: boolean;
  settingsLoadedFromServer: boolean;
  settingsDocExists: boolean;
  loadingBanners: boolean;
  usingDemoCatalog: boolean;
  claimFlashSaleSlot: (
    saleId: string,
    claimerUid: string
  ) => Promise<{ claimed: boolean; reason?: string }>;
  submitInquiry: (data: {
    name: string;
    email: string;
    phone: string;
    branch: string;
    serviceType: string;
    message: string;
  }) => Promise<void>;
  logAndSendNotification: (params: {
    userId: string;
    recipientEmail: string;
    recipientPhone?: string;
    type: string;
    title: string;
    message: string;
    orderId?: string;
  }) => Promise<void>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { user, isStaff, isSuperAdmin, authReady } = useAuth();

  const [initialCache] = useState(() => {
    const rawSettings = readCachedJson<StoreSetting>(CACHE_SETTINGS_KEY);
    const rawBanners = readCachedJson<BannerSlide[]>(CACHE_BANNERS_KEY);
    const rawProducts = readCachedJson<Product[]>(CACHE_PRODUCTS_KEY);
    const rawPackages = readCachedJson<SolarPackage[]>(CACHE_PACKAGES_KEY);
    const rawFeatured = readCachedJson<FeaturedSectionConfig[]>(CACHE_FEATURED_KEY);
    return {
      settings:
        rawSettings && typeof rawSettings === 'object' && !Array.isArray(rawSettings)
          ? rawSettings
          : null,
      banners: Array.isArray(rawBanners) ? rawBanners : null,
      products: Array.isArray(rawProducts) ? rawProducts : null,
      packages: Array.isArray(rawPackages) ? rawPackages : null,
      featured: Array.isArray(rawFeatured) ? rawFeatured : null,
    };
  });

  // Public storefront listeners (permanently connected, independent of auth state)
  const [publicProducts, setPublicProducts] = useState<Product[]>(
    () => initialCache.products || []
  );
  const [publicPackages, setPublicPackages] = useState<SolarPackage[]>(
    () => initialCache.packages || []
  );
  const [publicBanners, setPublicBanners] = useState<BannerSlide[]>(
    () => initialCache.banners || []
  );
  const [featuredSectionDocs, setFeaturedSectionDocs] = useState<FeaturedSectionConfig[]>(
    () => initialCache.featured || []
  );
  const [publicReviews, setPublicReviews] = useState<Review[]>([]);

  // Staff full-collection overlays (merged seamlessly when staff signs in)
  const [staffProducts, setStaffProducts] = useState<Product[] | null>(null);
  const [staffPackages, setStaffPackages] = useState<SolarPackage[] | null>(null);
  const [staffBanners, setStaffBanners] = useState<BannerSlide[] | null>(null);
  const [staffReviews, setStaffReviews] = useState<Review[] | null>(null);
  const [publicFlashSales, setPublicFlashSales] = useState<FlashSale[]>([]);
  const [staffFlashSales, setStaffFlashSales] = useState<FlashSale[] | null>(null);
  const [userSpecialPackages, setUserSpecialPackages] = useState<SolarPackage[]>([]);

  const [hasLoadedProducts, setHasLoadedProducts] = useState(
    () => Boolean(initialCache.products && initialCache.products.length > 0)
  );
  const [hasLoadedPackages, setHasLoadedPackages] = useState(
    () => Boolean(initialCache.packages && initialCache.packages.length > 0)
  );
  const [hasLoadedSettings, setHasLoadedSettings] = useState(() => Boolean(initialCache.settings));
  const [settingsLoadedFromServer, setSettingsLoadedFromServer] = useState(false);
  const [settingsDocExists, setSettingsDocExists] = useState(false);
  const [hasLoadedBanners, setHasLoadedBanners] = useState(() => Boolean(initialCache.banners));

  const autoSyncedRef = useRef(false);
  const liveReceivedRef = useRef({
    products: false,
    packages: false,
    banners: false,
    settings: false,
    featured: false,
  });
  const [storeSettings, setStoreSettings] = useState<StoreSetting>(() =>
    normalizeStoreSettings(initialCache.settings)
  );

  const [customerOrders, setCustomerOrders] = useState<Order[]>([]);
  const [customerPayments, setCustomerPayments] = useState<PaymentRecord[]>([]);
  const [customerRefunds, setCustomerRefunds] = useState<RefundRequest[]>([]);
  const [customerNotifications, setCustomerNotifications] = useState<NotificationLog[]>([]);
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfig>({
    paystackConfigured: false,
    paystackSecretPresent: false,
    paystackPublicKey: '',
    flutterwaveConfigured: false,
    flutterwaveSecretPresent: false,
    flutterwavePublicKey: '',
    emailConfigured: false,
    whatsappConfigured: false,
    mapsConfigured: Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY),
    mode: 'sandbox',
  });

  // Load safe payment & gateway config from backend
  useEffect(() => {
    fetch('/api/payments/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setGatewayConfig(data);
      })
      .catch(() => {
        // fallback defaults
      });
  }, []);

  // Hydrate full-size IndexedDB snapshots immediately on startup before Firestore network resolves
  useEffect(() => {
    let active = true;
    Promise.all([
      idbReadSnapshot<StoreSetting>(CACHE_SETTINGS_KEY),
      idbReadSnapshot<BannerSlide[]>(CACHE_BANNERS_KEY),
      idbReadSnapshot<Product[]>(CACHE_PRODUCTS_KEY),
      idbReadSnapshot<SolarPackage[]>(CACHE_PACKAGES_KEY),
      idbReadSnapshot<FeaturedSectionConfig[]>(CACHE_FEATURED_KEY),
    ]).then(([cachedSettings, cachedBanners, cachedProducts, cachedPackages, cachedFeatured]) => {
      if (!active) return;
      if (cachedSettings && !liveReceivedRef.current.settings) {
        setStoreSettings(normalizeStoreSettings(cachedSettings));
        setHasLoadedSettings(true);
      }
      if (Array.isArray(cachedBanners) && !liveReceivedRef.current.banners) {
        setPublicBanners(cachedBanners);
        setHasLoadedBanners(true);
      }
      if (Array.isArray(cachedProducts) && cachedProducts.length > 0 && !liveReceivedRef.current.products) {
        setPublicProducts(cachedProducts);
        setHasLoadedProducts(true);
      }
      if (Array.isArray(cachedPackages) && cachedPackages.length > 0 && !liveReceivedRef.current.packages) {
        setPublicPackages(cachedPackages);
        setHasLoadedPackages(true);
      }
      if (Array.isArray(cachedFeatured) && !liveReceivedRef.current.featured) {
        setFeaturedSectionDocs(cachedFeatured);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Permanent public Firestore subscriptions (never blocked on authReady, never torn down on login/logout)
  useEffect(() => {
    const unsubProducts = onSnapshot(
      query(collection(db, 'products'), where('isPublished', '==', true)),
      (snap) => {
        liveReceivedRef.current.products = true;
        const list = snap.docs.map((d) => d.data() as Product);
        setPublicProducts(list);
        setHasLoadedProducts(true);
        writeCachedJson(CACHE_PRODUCTS_KEY, list);
      },
      (err) => {
        setHasLoadedProducts(true);
        if (!isSigningOutNow()) console.warn('Products snapshot notice:', err);
      }
    );

    const unsubPackages = onSnapshot(
      query(collection(db, 'packages'), where('isPublished', '==', true)),
      (snap) => {
        liveReceivedRef.current.packages = true;
        const list = snap.docs.map((d) => d.data() as SolarPackage);
        setPublicPackages(list);
        setHasLoadedPackages(true);
        writeCachedJson(CACHE_PACKAGES_KEY, list);
      },
      (err) => {
        setHasLoadedPackages(true);
        if (!isSigningOutNow()) console.warn('Packages snapshot notice:', err);
      }
    );

    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'storeConfig'),
      (snap) => {
        liveReceivedRef.current.settings = true;
        setSettingsDocExists(snap.exists());
        if (snap.exists()) {
          const merged = normalizeStoreSettings(snap.data() as StoreSetting);
          setStoreSettings(merged);
          writeCachedJson(CACHE_SETTINGS_KEY, merged);
        }
        setHasLoadedSettings(true);
        if (!snap.metadata.fromCache) {
          setSettingsLoadedFromServer(true);
        }
      },
      (err) => {
        setHasLoadedSettings(true);
        if (!isSigningOutNow()) console.warn('Settings snapshot notice:', err);
      }
    );

    const unsubReviews = onSnapshot(
      query(collection(db, 'reviews'), where('isPublished', '==', true)),
      (snap) => {
        setPublicReviews(snap.docs.map((d) => d.data() as Review));
      },
      (err) => {
        if (!isSigningOutNow()) console.warn('Reviews snapshot notice:', err);
      }
    );

    const unsubBanners = onSnapshot(
      query(collection(db, 'banners'), where('isActive', '==', true)),
      (snap) => {
        liveReceivedRef.current.banners = true;
        const list = snap.docs
          .map((d) => d.data() as BannerSlide)
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        setPublicBanners(list);
        setHasLoadedBanners(true);
        writeCachedJson(CACHE_BANNERS_KEY, list);
      },
      (err) => {
        setHasLoadedBanners(true);
        if (!isSigningOutNow()) console.warn('Banners snapshot notice:', err);
      }
    );

    const unsubFeaturedSections = onSnapshot(
      collection(db, 'featuredSections'),
      (snap) => {
        liveReceivedRef.current.featured = true;
        const list = snap.docs.map((d) => d.data() as FeaturedSectionConfig);
        setFeaturedSectionDocs(list);
        writeCachedJson(CACHE_FEATURED_KEY, list);
      },
      (err) => {
        if (!isSigningOutNow()) console.warn('Featured sections snapshot notice:', err);
      }
    );

    const unsubFlashSales = onSnapshot(
      query(collection(db, 'flashSales'), where('isActive', '==', true)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as FlashSale);
        setPublicFlashSales(list);
      },
      (err) => {
        if (!isSigningOutNow()) console.warn('Flash sales snapshot notice:', err);
      }
    );

    return () => {
      unsubProducts();
      unsubPackages();
      unsubSettings();
      unsubReviews();
      unsubBanners();
      unsubFeaturedSections();
      unsubFlashSales();
    };
  }, []);

  // Optional staff/admin overlay for unpublished/paused items (keeps public data visible seamlessly)
  useEffect(() => {
    if (!authReady || !isStaff) {
      setStaffProducts(null);
      setStaffPackages(null);
      setStaffReviews(null);
      setStaffBanners(null);
      setStaffFlashSales(null);
      return;
    }

    const unsubStaffProducts = onSnapshot(
      query(collection(db, 'products')),
      (snap) => {
        setStaffProducts(snap.docs.map((d) => d.data() as Product));
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'products')
    );

    const unsubStaffPackages = onSnapshot(
      query(collection(db, 'packages')),
      (snap) => {
        setStaffPackages(snap.docs.map((d) => d.data() as SolarPackage));
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'packages')
    );

    const unsubStaffReviews = onSnapshot(
      query(collection(db, 'reviews')),
      (snap) => {
        setStaffReviews(snap.docs.map((d) => d.data() as Review));
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'reviews')
    );

    const unsubStaffBanners = isSuperAdmin
      ? onSnapshot(
          query(collection(db, 'banners')),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BannerSlide)
              .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
            setStaffBanners(list);
          },
          (err) => handleAuthSnapshotError(err, OperationType.LIST, 'banners')
        )
      : () => {};

    const unsubStaffFlashSales = isSuperAdmin
      ? onSnapshot(
          query(collection(db, 'flashSales')),
          (snap) => {
            setStaffFlashSales(snap.docs.map((d) => d.data() as FlashSale));
          },
          (err) => handleAuthSnapshotError(err, OperationType.LIST, 'flashSales')
        )
      : () => {};

    return () => {
      unsubStaffProducts();
      unsubStaffPackages();
      unsubStaffReviews();
      unsubStaffBanners();
      unsubStaffFlashSales();
    };
  }, [authReady, isStaff, isSuperAdmin]);

  // Subscribe to signed-in customer's orders, payments, refunds, notifications, and private special packages
  useEffect(() => {
    if (!authReady || !user) {
      setCustomerOrders([]);
      setCustomerPayments([]);
      setCustomerRefunds([]);
      setCustomerNotifications([]);
      setUserSpecialPackages([]);
      return;
    }

    const toMs = (ts: unknown): number => {
      if (!ts) return 0;
      if (
        typeof ts === 'object' &&
        ts !== null &&
        'toMillis' in ts &&
        typeof (ts as { toMillis: () => number }).toMillis === 'function'
      ) {
        return (ts as { toMillis: () => number }).toMillis();
      }
      if (typeof ts === 'object' && ts !== null && 'seconds' in ts) {
        return Number((ts as { seconds: number }).seconds) * 1000;
      }
      return 0;
    };

    const unsubOrders = onSnapshot(
      query(collection(db, 'orders'), where('userId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as Order);
        list.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setCustomerOrders(list);
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'orders')
    );

    const unsubPayments = onSnapshot(
      query(collection(db, 'payments'), where('userId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as PaymentRecord);
        list.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setCustomerPayments(list);
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'payments')
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('userId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as NotificationLog);
        list.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setCustomerNotifications(list);
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'notifications')
    );

    const unsubRefunds = onSnapshot(
      query(collection(db, 'refunds'), where('userId', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as RefundRequest);
        list.sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
        setCustomerRefunds(list);
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'refunds')
    );

    const unsubSpecialPackages = onSnapshot(
      query(collection(db, 'packages'), where('assignedUserId', '==', user.uid)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as SolarPackage)
          .filter((p) => !p.isDemo);
        list.sort((a, b) => toMs(b.updatedAt) - toMs(a.updatedAt));
        setUserSpecialPackages(list);
      },
      (err) => handleAuthSnapshotError(err, OperationType.LIST, 'packages')
    );

    return () => {
      unsubOrders();
      unsubPayments();
      unsubNotifs();
      unsubRefunds();
      unsubSpecialPackages();
    };
  }, [authReady, user]);

  const firestoreProducts = staffProducts ?? publicProducts;
  const firestorePackages = staffPackages ?? publicPackages;
  const firestoreBanners = staffBanners ?? publicBanners;
  const reviews = staffReviews ?? publicReviews;

  const hasOldDemoProduct = firestoreProducts.some((p) => p.isDemo);
  const hasOldDemoPkg = firestorePackages.some(
    (p) => p.isDemo || p.id === 'demo-offnot-4kva-package'
  );
  const hasOldWikiImage = firestoreProducts.some(
    (p) => typeof p.imageUrl === 'string' && p.imageUrl.includes('wikimedia.org')
  );

  // Only treat as unseeded/demo if database truly has 0 products & 0 packages, or legacy demo records
  const usingDemoCatalog =
    hasLoadedProducts &&
    hasLoadedPackages &&
    ((firestoreProducts.length === 0 && firestorePackages.length === 0) ||
      hasOldDemoProduct ||
      hasOldDemoPkg ||
      hasOldWikiImage);

  useEffect(() => {
    if (
      !authReady ||
      !isSuperAdmin ||
      !hasLoadedProducts ||
      !hasLoadedPackages ||
      autoSyncedRef.current
    ) {
      return;
    }
    if (usingDemoCatalog) {
      autoSyncedRef.current = true;
      seedInitialCatalogIfAdmin().catch((err) => {
        console.warn('Auto catalog sync notice:', err);
        autoSyncedRef.current = false;
      });
    }
  }, [authReady, isSuperAdmin, hasLoadedProducts, hasLoadedPackages, usingDemoCatalog]);

  const realFirestoreProducts = firestoreProducts.filter(
    (p) => !p.isDemo && !(typeof p.imageUrl === 'string' && p.imageUrl.includes('wikimedia.org'))
  );
  const realFirestorePackages = firestorePackages.filter(
    (p) =>
      !p.isDemo &&
      p.id !== 'demo-offnot-4kva-package' &&
      !(p.isSpecialCustomerPackage || Boolean(p.assignedUserId))
  );

  // Never flash default seed products/packages before real Firestore data arrives
  const loadingCatalog = !hasLoadedProducts || !hasLoadedPackages;
  const products = !hasLoadedProducts
    ? []
    : realFirestoreProducts.length > 0
      ? realFirestoreProducts
      : OFFNOT_PRODUCTS;

  const packages = !hasLoadedPackages
    ? []
    : [...(realFirestorePackages.length > 0 ? realFirestorePackages : OFFNOT_PACKAGES)].sort(
        (a, b) => a.priceNgn - b.priceNgn
      );

  const specialPackages = user
    ? userSpecialPackages.filter((sp) => !sp.assignedUserId || sp.assignedUserId === user.uid)
    : [];

  const staffSpecialPackages = (staffPackages ?? [])
    .filter((p) => !p.isDemo && (p.isSpecialCustomerPackage || Boolean(p.assignedUserId)))
    .sort((a, b) => a.priceNgn - b.priceNgn);

  async function submitInquiry(data: {
    name: string;
    email: string;
    phone: string;
    branch: string;
    serviceType: string;
    message: string;
  }) {
    const id = `inq_${Date.now()}`;
    try {
      await setDoc(doc(db, 'inquiries', id), {
        id,
        name: data.name.trim().slice(0, 120),
        email: data.email.trim().slice(0, 160),
        phone: data.phone.trim().slice(0, 32),
        branch: data.branch.trim().slice(0, 80),
        serviceType: data.serviceType.trim().slice(0, 100),
        message: data.message.trim().slice(0, 2000),
        status: 'NEW',
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `inquiries/${id}`);
    }
  }

  async function logAndSendNotification(params: {
    userId: string;
    recipientEmail: string;
    recipientPhone?: string;
    type: string;
    title: string;
    message: string;
    orderId?: string;
  }) {
    let status: 'SENT' | 'LOGGED' = 'LOGGED';
    try {
      const res = await fetch('/api/notifications/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmail: params.recipientEmail,
          recipientPhone: params.recipientPhone || '',
          subject: `[OFFNOT ENERGY] ${params.title}`,
          message: params.message,
          type: params.type,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as { status?: string };
        if (json.status === 'SENT') status = 'SENT';
      }
    } catch {
      // continue to log in Firestore
    }

    const id = `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    try {
      await setDoc(doc(db, 'notifications', id), {
        id,
        userId: params.userId,
        recipientEmail: params.recipientEmail.slice(0, 160),
        recipientPhone: (params.recipientPhone || '').slice(0, 32),
        type: params.type.slice(0, 80),
        title: params.title.slice(0, 160),
        message: params.message.slice(0, 1500),
        channel: status === 'SENT' ? 'email' : 'in_app',
        status,
        isRead: false,
        orderId: (params.orderId || '').slice(0, 128),
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('Notification log write skipped:', err);
    }
  }

  async function claimFlashSaleSlot(
    saleId: string,
    claimerUid: string
  ): Promise<{ claimed: boolean; reason?: string }> {
    if (!saleId || !claimerUid) {
      return { claimed: false, reason: 'Missing flash sale or user ID.' };
    }
    try {
      return await runTransaction(db, async (tx) => {
        const saleRef = doc(db, 'flashSales', saleId);
        const snap = await tx.get(saleRef);
        if (!snap.exists()) {
          return { claimed: false, reason: 'Flash sale no longer exists.' };
        }
        const sale = snap.data() as FlashSale;
        const currentIds = Array.isArray(sale.claimedUserIds) ? sale.claimedUserIds : [];
        if (currentIds.includes(claimerUid)) {
          return { claimed: true };
        }
        if (!sale.isActive || sale.status === 'PAUSED') {
          return { claimed: false, reason: 'Flash sale has ended.' };
        }
        const currentCount = Math.max(0, Number(sale.claimedCount) || 0);
        const maxBuyers = Math.max(1, Number(sale.maxBuyers) || 1);
        if (currentCount >= maxBuyers || sale.status === 'SOLD_OUT') {
          return { claimed: false, reason: 'All flash sale slots have already been claimed.' };
        }
        const nextCount = currentCount + 1;
        const soldOut = nextCount >= maxBuyers;
        tx.update(saleRef, {
          claimedCount: nextCount,
          claimedUserIds: [...currentIds, claimerUid].slice(0, 500),
          status: soldOut ? 'SOLD_OUT' : 'ACTIVE',
          isActive: soldOut ? false : true,
          updatedAt: serverTimestamp(),
        });
        return { claimed: true };
      });
    } catch (err) {
      console.warn('Flash sale slot claim error:', err);
      return {
        claimed: false,
        reason: err instanceof Error ? err.message : 'Could not claim flash sale slot.',
      };
    }
  }

  const activeFromFirestore = firestoreBanners.filter((b) => b.isActive);
  const activeBanners = !hasLoadedBanners
    ? []
    : activeFromFirestore.length > 0
      ? activeFromFirestore
      : DEFAULT_BANNER_SLIDES;
  const flashSales = staffFlashSales ?? publicFlashSales;
  const nowIso = new Date().toISOString();
  const activeFlashSales = publicFlashSales.filter((sale) => {
    if (!sale.isActive || sale.status !== 'ACTIVE') return false;
    if ((sale.claimedCount || 0) >= (sale.maxBuyers || 1)) return false;
    if (sale.endsAt && sale.endsAt < nowIso) return false;
    return true;
  });

  const rawLogoUrl = storeSettings.logoUrl?.trim();
  const logoUrl =
    !rawLogoUrl ||
    rawLogoUrl === LEGACY_DEFAULT_LOGO_URL ||
    rawLogoUrl === LEGACY_SLOW_LOGO_URL
      ? DEFAULT_LOGO_URL
      : rawLogoUrl;
  const rawFaviconUrl = storeSettings.faviconUrl?.trim();
  const faviconUrl =
    !rawFaviconUrl ||
    rawFaviconUrl === LEGACY_DEFAULT_LOGO_URL ||
    rawFaviconUrl === LEGACY_SLOW_LOGO_URL
      ? DEFAULT_FAVICON_URL
      : rawFaviconUrl;
  const rawAppIconUrl = storeSettings.appIconUrl?.trim();
  const appIconUrl =
    !rawAppIconUrl ||
    rawAppIconUrl === '/pwa-512x512.png' ||
    rawAppIconUrl === LEGACY_SLOW_LOGO_URL
      ? DEFAULT_APP_ICON_URL
      : rawAppIconUrl;
  const featuredSectionImages: Record<string, string> = {
    ...DEFAULT_FEATURED_SECTION_IMAGES,
  };
  for (const item of featuredSectionDocs) {
    if (item?.key && item?.imageUrl?.trim()) {
      featuredSectionImages[item.key] = item.imageUrl.trim();
    }
  }

  return (
    <StoreContext.Provider
      value={{
        products,
        packages,
        specialPackages,
        staffSpecialPackages,
        storeSettings,
        logoUrl,
        faviconUrl,
        appIconUrl,
        banners: firestoreBanners,
        activeBanners,
        flashSales,
        activeFlashSales,
        featuredSectionImages,
        reviews,
        customerOrders,
        customerPayments,
        customerRefunds,
        customerNotifications,
        gatewayConfig,
        loadingCatalog,
        loadingSettings: !hasLoadedSettings,
        settingsLoadedFromServer,
        settingsDocExists,
        loadingBanners: !hasLoadedBanners,
        usingDemoCatalog,
        claimFlashSaleSlot,
        submitInquiry,
        logAndSendNotification,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
