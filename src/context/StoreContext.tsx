import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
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
  auth,
  db,
  handleAuthSnapshotError,
  isSigningOutNow,
  OperationType,
} from '../firebase';
import {
  ensureSupabaseConfigured,
  isSupabaseSchemaMissingError,
  subscribeSupabaseConfig,
  supabase,
} from '../lib/supabase';
import type {
  BannerSlide,
  FeaturedSectionConfig,
  FlashSale,
  GatewayConfig,
  InstalmentScheduleItem,
  NotificationLog,
  Order,
  OrderItem,
  PageRoute,
  PaymentRecord,
  PricingRateAuditLog,
  Product,
  ProductCategory,
  RefundRequest,
  Review,
  SolarPackage,
  StoreSetting,
} from '../types';
import { normalizePricingConfig } from '../shared/instalmentPricing';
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
import {
  sanitizeAssetImageUrl,
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
  sanitizeText,
} from '../utils/sanitize';
import { useAuth } from './AuthContext';

const CACHE_SETTINGS_KEY = 'offnot_cache_settings_v1';
const CACHE_BANNERS_KEY = 'offnot_cache_banners_v1';
const CACHE_PRODUCTS_KEY = 'offnot_cache_products_v1';
const CACHE_PACKAGES_KEY = 'offnot_cache_packages_v1';
const CACHE_FEATURED_KEY = 'offnot_cache_featured_v1';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_STORE_SETTINGS,
      instalmentPricingConfig: normalizePricingConfig(DEFAULT_STORE_SETTINGS.instalmentPricingConfig),
    };
  }
  return {
    ...DEFAULT_STORE_SETTINGS,
    ...raw,
    allowedDurations:
      Array.isArray(raw.allowedDurations) && raw.allowedDurations.length > 0
        ? raw.allowedDurations
        : DEFAULT_STORE_SETTINGS.allowedDurations,
    monthlyMarkupPercent:
      typeof raw.monthlyMarkupPercent === 'number' && Number.isFinite(raw.monthlyMarkupPercent)
        ? raw.monthlyMarkupPercent
        : 0,
    weeklyMarkupPercent:
      typeof raw.weeklyMarkupPercent === 'number' && Number.isFinite(raw.weeklyMarkupPercent)
        ? raw.weeklyMarkupPercent
        : 0,
    instalmentPricingConfig: normalizePricingConfig(raw.instalmentPricingConfig),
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

function mapSupabaseProductRow(row: Record<string, unknown>): Product {
  const invRaw = row.inventory;
  const invObj = Array.isArray(invRaw)
    ? (invRaw[0] as Record<string, unknown> | undefined)
    : (invRaw as Record<string, unknown> | null | undefined);
  return {
    id: String(row.id),
    name: String(row.name || ''),
    model: String(row.model || ''),
    category: (row.category || 'Solar Accessories') as ProductCategory,
    description: String(row.description || ''),
    specs: String(row.specs || ''),
    priceNgn: Number(row.price_ngn) || 0,
    installerPriceNgn:
      row.installer_price_ngn !== null && row.installer_price_ngn !== undefined
        ? Number(row.installer_price_ngn)
        : undefined,
    stock: invObj ? Number(invObj.stock_quantity) || 0 : Number(row.stock) || 0,
    lowStockThreshold: invObj ? Number(invObj.low_stock_threshold) || 3 : 3,
    imageUrl: row.image_url ? String(row.image_url) : '',
    warranty: row.warranty ? String(row.warranty) : '',
    allowInstalment: row.allow_instalment !== false,
    monthlyMarkupPercent:
      row.monthly_markup_percent !== null && row.monthly_markup_percent !== undefined
        ? Number(row.monthly_markup_percent)
        : undefined,
    isBestSeller: Boolean(row.is_best_seller),
    isPublished: row.is_published !== false,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabasePackageRow(row: Record<string, unknown>): SolarPackage {
  return {
    id: String(row.id),
    name: String(row.name || ''),
    capacityKva: String(row.capacity_kva || ''),
    inverterCapacity: String(row.inverter_capacity || ''),
    batteryCapacity: String(row.battery_capacity || ''),
    batteryTechnology: String(row.battery_technology || ''),
    panelQuantity: Number(row.panel_quantity) || 0,
    panelWattage: String(row.panel_wattage || ''),
    accessoriesIncluded: String(row.accessories_included || ''),
    installationDetails: String(row.installation_details || ''),
    warrantyInfo: String(row.warranty_info || ''),
    loadCapacity: row.load_capacity ? String(row.load_capacity) : '',
    description: String(row.description || ''),
    priceNgn: Number(row.price_ngn) || 0,
    instalmentSurchargeNgn: Number(row.instalment_surcharge_ngn) || 0,
    monthlyMarkupPercent:
      row.monthly_markup_percent !== null && row.monthly_markup_percent !== undefined
        ? Number(row.monthly_markup_percent)
        : undefined,
    allowedDurations: Array.isArray(row.allowed_durations)
      ? row.allowed_durations.map((n) => Number(n)).filter((n) => n >= 1)
      : [1, 2, 3, 4],
    initialDepositPercent:
      row.initial_deposit_percent !== null && row.initial_deposit_percent !== undefined
        ? Number(row.initial_deposit_percent)
        : 0,
    adminChargePercent:
      row.admin_charge_percent !== null && row.admin_charge_percent !== undefined
        ? Number(row.admin_charge_percent)
        : 0,
    imageUrl: row.image_url ? String(row.image_url) : '',
    isFeatured: Boolean(row.is_featured),
    isPublished: row.is_published !== false,
    assignedUserId: row.assigned_user_id ? String(row.assigned_user_id) : undefined,
    assignedUserEmail: row.assigned_user_email ? String(row.assigned_user_email) : undefined,
    assignedUserName: row.assigned_user_name ? String(row.assigned_user_name) : undefined,
    isSpecialCustomerPackage: Boolean(row.is_special_customer_package),
    specialNote: row.special_note ? String(row.special_note) : undefined,
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabaseOrderRow(row: Record<string, unknown>): Order {
  const rawItems = Array.isArray(row.order_items)
    ? (row.order_items as Array<Record<string, unknown>>)
    : [];
  const items: OrderItem[] = rawItems.map((it) => ({
    productId: String(it.product_id || ''),
    name: String(it.product_name || ''),
    model: String(it.model || ''),
    category: (it.category || 'Solar Accessories') as ProductCategory,
    quantity: Number(it.quantity) || 1,
    unitPriceNgn: Number(it.unit_price_ngn) || 0,
    lineTotalNgn: Number(it.line_total_ngn) || 0,
  }));

  const rawPayments = Array.isArray(row.instalment_payments)
    ? (row.instalment_payments as Array<Record<string, unknown>>)
    : [];
  const schedule: InstalmentScheduleItem[] | undefined =
    rawPayments.length > 0
      ? rawPayments
          .map((sp) => ({
            instalmentNumber: Number(sp.instalment_number) || 1,
            label: String(sp.label || `Instalment ${sp.instalment_number || 1}`),
            dueDate: String(sp.due_date || '').split('T')[0],
            amountNgn: Number(sp.amount_due_ngn) || 0,
            status: (sp.status === 'PAID' || sp.status === 'AWAITING_VERIFICATION'
              ? sp.status
              : 'PENDING') as InstalmentScheduleItem['status'],
            paidAt: sp.paid_at ? String(sp.paid_at).split('T')[0] : undefined,
            paymentReference: sp.payment_reference ? String(sp.payment_reference) : undefined,
          }))
          .sort((a, b) => a.instalmentNumber - b.instalmentNumber)
      : undefined;

  const planRaw = Array.isArray(row.instalment_plans)
    ? (row.instalment_plans[0] as Record<string, unknown> | undefined)
    : (row.instalment_plans as Record<string, unknown> | null | undefined);
  const deliveryRaw = Array.isArray(row.delivery_records)
    ? (row.delivery_records[0] as Record<string, unknown> | undefined)
    : (row.delivery_records as Record<string, unknown> | null | undefined);
  const installRaw = Array.isArray(row.installation_bookings)
    ? (row.installation_bookings[0] as Record<string, unknown> | undefined)
    : (row.installation_bookings as Record<string, unknown> | null | undefined);

  const nextPendingDue = schedule?.find((s) => s.status !== 'PAID')?.dueDate;

  return {
    id: String(row.id),
    orderNumber: String(row.order_number || ''),
    userId: String(row.user_id || ''),
    customerName: String(row.customer_name || ''),
    customerEmail: String(row.customer_email || ''),
    customerPhone: String(row.customer_phone || ''),
    orderType: row.order_type === 'package_order' ? 'package_order' : 'product_order',
    items,
    packageId: row.package_id ? String(row.package_id) : undefined,
    packageName: row.package_name ? String(row.package_name) : undefined,
    subtotalNgn: Number(row.subtotal_ngn) || 0,
    instalmentSurchargeNgn: Number(row.instalment_surcharge_ngn) || 0,
    deliveryFeeNgn: Number(row.delivery_fee_ngn) || 0,
    installationFeeNgn: Number(row.installation_fee_ngn) || 0,
    adminChargeNgn: Number(row.admin_charge_ngn) || 0,
    totalAmountNgn: Number(row.total_amount_ngn) || 0,
    amountPaidNgn: Number(row.amount_paid_ngn) || 0,
    outstandingBalanceNgn: Number(row.outstanding_balance_ngn) || 0,
    paymentPlan: row.payment_plan === 'instalment' ? 'instalment' : 'full',
    paymentFrequency: (row.payment_frequency || 'full') as Order['paymentFrequency'],
    durationMonths: Number(row.duration_months) || 1,
    durationCount: Number(row.duration_count ?? row.duration_months) || 1,
    monthlyInstalmentNgn: Number(row.monthly_instalment_ngn) || 0,
    initialDepositNgn: Number(row.initial_deposit_ngn) || 0,
    originalProductPriceNgn:
      row.original_product_price_ngn !== null && row.original_product_price_ngn !== undefined
        ? Number(row.original_product_price_ngn)
        : Number(row.subtotal_ngn) || 0,
    approvedServiceChargePercent:
      row.approved_service_charge_percent !== null &&
      row.approved_service_charge_percent !== undefined
        ? Number(row.approved_service_charge_percent)
        : undefined,
    serviceChargeNgn:
      row.service_charge_ngn !== null && row.service_charge_ngn !== undefined
        ? Number(row.service_charge_ngn)
        : Number(row.instalment_surcharge_ngn) || 0,
    pricingSnapshot:
      row.pricing_snapshot && typeof row.pricing_snapshot === 'object'
        ? (row.pricing_snapshot as Order['pricingSnapshot'])
        : null,
    approvalStatus: (row.approval_status || 'NOT_REQUIRED') as Order['approvalStatus'],
    approvalNotes: row.approval_notes ? String(row.approval_notes) : '',
    approvedBy: row.approved_by ? String(row.approved_by) : undefined,
    paymentStatus: (row.payment_status || 'UNPAID') as Order['paymentStatus'],
    orderStatus: (row.order_status || 'AWAITING_PAYMENT') as Order['orderStatus'],
    deliveryAuthorized: Boolean(row.delivery_authorized),
    deliveryAddress: String(row.delivery_address || ''),
    deliveryState: row.delivery_state ? String(row.delivery_state) : undefined,
    deliveryBranch: row.delivery_branch ? String(row.delivery_branch) : undefined,
    deliveryScheduledDate: deliveryRaw?.scheduled_date
      ? String(deliveryRaw.scheduled_date)
      : undefined,
    installationScheduledDate: installRaw?.scheduled_date
      ? String(installRaw.scheduled_date)
      : undefined,
    nextPaymentDueDate:
      (planRaw?.next_due_date ? String(planRaw.next_due_date) : undefined) || nextPendingDue || '',
    schedule,
    acceptedPolicyAt: String(row.accepted_policy_at || row.created_at || new Date().toISOString()),
    overrideApplied: Boolean(row.override_applied),
    overrideBy: row.override_by ? String(row.override_by) : undefined,
    overrideReason: row.override_reason ? String(row.override_reason) : undefined,
    refundStatus: (row.refund_status || 'NONE') as Order['refundStatus'],
    refundAmountNgn: Number(row.refund_amount_ngn) || 0,
    refundRequestedAt: row.refund_requested_at ? String(row.refund_requested_at) : undefined,
    refundNotes: row.refund_notes ? String(row.refund_notes) : undefined,
    flashSaleId: row.flash_sale_id ? String(row.flash_sale_id) : undefined,
    flashSaleDiscountNgn: Number(row.flash_sale_discount_ngn) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabasePaymentRow(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    receiptNumber: String(row.receipt_number || ''),
    reference: String(row.reference || ''),
    orderId: String(row.order_id || ''),
    orderNumber: String(row.order_number || ''),
    userId: String(row.user_id || ''),
    customerName: String(row.customer_name || ''),
    customerEmail: String(row.customer_email || ''),
    amountNgn: Number(row.amount_ngn) || 0,
    method: (row.method || 'bank_transfer') as PaymentRecord['method'],
    channel: row.channel ? String(row.channel) : undefined,
    status: (row.status || 'PENDING_VERIFICATION') as PaymentRecord['status'],
    instalmentNumber:
      row.instalment_number !== null && row.instalment_number !== undefined
        ? Number(row.instalment_number)
        : undefined,
    verifiedBy: row.verified_by ? String(row.verified_by) : undefined,
    notes: row.notes ? String(row.notes) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabaseRefundRow(row: Record<string, unknown>): RefundRequest {
  return {
    id: String(row.id),
    orderId: String(row.order_id || ''),
    orderNumber: String(row.order_number || ''),
    userId: String(row.user_id || ''),
    customerName: String(row.customer_name || ''),
    customerEmail: String(row.customer_email || ''),
    customerPhone: row.customer_phone ? String(row.customer_phone) : undefined,
    amountRequestedNgn: Number(row.amount_requested_ngn) || 0,
    reason: String(row.reason || ''),
    bankName: String(row.bank_name || ''),
    accountNumber: String(row.account_number || ''),
    accountName: String(row.account_name || ''),
    status: (row.status || 'REQUESTED') as RefundRequest['status'],
    adminNotes: row.admin_notes ? String(row.admin_notes) : undefined,
    refundReference: row.refund_reference ? String(row.refund_reference) : undefined,
    processedBy: row.processed_by ? String(row.processed_by) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSupabaseNotificationRow(row: Record<string, unknown>): NotificationLog {
  return {
    id: String(row.id),
    userId: String(row.user_id || ''),
    recipientEmail: row.recipient_email ? String(row.recipient_email) : undefined,
    recipientPhone: row.recipient_phone ? String(row.recipient_phone) : undefined,
    type: String(row.type || ''),
    title: String(row.title || ''),
    message: String(row.message || ''),
    channel: (row.channel || 'in_app') as NotificationLog['channel'],
    status: (row.status || 'LOGGED') as NotificationLog['status'],
    orderId: row.order_id ? String(row.order_id) : undefined,
    isRead: Boolean(row.is_read),
    readAt: row.read_at ? String(row.read_at) : undefined,
    createdAt: row.created_at,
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
  pricingAuditLogs: PricingRateAuditLog[];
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
  const { user, profileId, isStaff, isSuperAdmin, authReady, supabaseSchemaReady } = useAuth();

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

  // Supabase public overlays (take precedence whenever migrated records exist in PostgreSQL)
  const [sbProducts, setSbProducts] = useState<Product[] | null>(null);
  const [sbPackages, setSbPackages] = useState<SolarPackage[] | null>(null);
  const [sbBanners, setSbBanners] = useState<BannerSlide[] | null>(null);
  const [sbFeaturedDocs, setSbFeaturedDocs] = useState<FeaturedSectionConfig[] | null>(null);
  const [sbReviews, setSbReviews] = useState<Review[] | null>(null);
  const [sbFlashSales, setSbFlashSales] = useState<FlashSale[] | null>(null);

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
  const [pricingAuditLogs, setPricingAuditLogs] = useState<PricingRateAuditLog[]>([]);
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

  // Hydrate full-size IndexedDB snapshots immediately on startup before network resolves
  useEffect(() => {
    let active = true;
    Promise.all([
      idbReadSnapshot<StoreSetting>(CACHE_SETTINGS_KEY),
      idbReadSnapshot<BannerSlide[]>(CACHE_BANNERS_KEY),
      idbReadSnapshot<Product[]>(CACHE_PRODUCTS_KEY),
      idbReadSnapshot<SolarPackage[]>(CACHE_PACKAGES_KEY),
      idbReadSnapshot<FeaturedSectionConfig[]>(CACHE_FEATURED_KEY),
    ])
      .then(([cachedSettings, cachedBanners, cachedProducts, cachedPackages, cachedFeatured]) => {
        if (!active) return;
        if (cachedSettings && !liveReceivedRef.current.settings) {
          setStoreSettings(normalizeStoreSettings(cachedSettings));
          setHasLoadedSettings(true);
        }
        if (Array.isArray(cachedBanners) && !liveReceivedRef.current.banners) {
          setPublicBanners(cachedBanners);
          setHasLoadedBanners(true);
        }
        if (
          Array.isArray(cachedProducts) &&
          cachedProducts.length > 0 &&
          !liveReceivedRef.current.products
        ) {
          setPublicProducts(cachedProducts);
          setHasLoadedProducts(true);
        }
        if (
          Array.isArray(cachedPackages) &&
          cachedPackages.length > 0 &&
          !liveReceivedRef.current.packages
        ) {
          setPublicPackages(cachedPackages);
          setHasLoadedPackages(true);
        }
        if (Array.isArray(cachedFeatured) && !liveReceivedRef.current.featured) {
          setFeaturedSectionDocs(cachedFeatured);
        }
      })
      .catch(() => {
        // ignore IndexedDB unavailable in restricted iframes
      });
    return () => {
      active = false;
    };
  }, []);

  // Load public catalog & settings from Supabase when tables exist (preserves Firebase public storefront if tables are empty or unmigrated)
  const loadSupabasePublicCatalog = useCallback(async () => {
    if (!supabase || !supabaseSchemaReady) return;
    try {
      const [
        prodRes,
        pkgRes,
        bannerRes,
        featRes,
        revRes,
        flashRes,
        settingsRes,
      ] = await Promise.all([
        supabase
          .from('products')
          .select('*, inventory(stock_quantity, low_stock_threshold)')
          .order('created_at', { ascending: true }),
        supabase
          .from('solar_packages')
          .select('*')
          .order('price_ngn', { ascending: true }),
        supabase.from('banners').select('*').order('sort_order', { ascending: true }),
        supabase.from('featured_sections').select('*'),
        supabase
          .from('reviews')
          .select('*')
          .order('created_at', { ascending: false }),
        supabase.from('flash_sales').select('*'),
        supabase.from('store_settings').select('*').eq('id', 'storeConfig').maybeSingle(),
      ]);

      if (!prodRes.error && Array.isArray(prodRes.data) && prodRes.data.length > 0) {
        setSbProducts(
          prodRes.data.map((r) => mapSupabaseProductRow(r as Record<string, unknown>))
        );
        setHasLoadedProducts(true);
      }

      if (!pkgRes.error && Array.isArray(pkgRes.data) && pkgRes.data.length > 0) {
        setSbPackages(
          pkgRes.data.map((r) => mapSupabasePackageRow(r as Record<string, unknown>))
        );
        setHasLoadedPackages(true);
      }

      if (!bannerRes.error && Array.isArray(bannerRes.data) && bannerRes.data.length > 0) {
        setSbBanners(
          bannerRes.data.map((b) => ({
            id: String(b.id),
            title: String(b.title || ''),
            subtitle: b.subtitle ? String(b.subtitle) : '',
            ctaText: String(b.cta_text || 'Explore'),
            ctaRoute: (b.cta_route || 'packages') as PageRoute,
            imageUrl: b.image_url ? String(b.image_url) : '',
            themeVariant: (b.theme_variant || 'emerald') as BannerSlide['themeVariant'],
            displayMode: (b.display_mode || 'text_banner') as BannerSlide['displayMode'],
            sortOrder: Number(b.sort_order) || 0,
            isActive: b.is_active !== false,
            createdAt: b.created_at,
            updatedAt: b.updated_at,
          }))
        );
        setHasLoadedBanners(true);
      }

      if (!featRes.error && Array.isArray(featRes.data) && featRes.data.length > 0) {
        setSbFeaturedDocs(
          featRes.data.map((f) => ({
            id: String(f.id),
            key: String(f.key || ''),
            label: String(f.label || ''),
            imageUrl: String(f.image_url || ''),
            updatedAt: f.updated_at,
          }))
        );
      }

      if (!revRes.error && Array.isArray(revRes.data) && revRes.data.length > 0) {
        setSbReviews(
          revRes.data.map((r) => ({
            id: String(r.id),
            userId: String(r.user_id || ''),
            customerName: String(r.customer_name || ''),
            location: String(r.location || ''),
            packageOrProduct: String(r.package_or_product || ''),
            rating: Number(r.rating) || 5,
            quote: String(r.quote || ''),
            isPublished: Boolean(r.is_published),
            createdAt: r.created_at,
          }))
        );
      }

      if (!flashRes.error && Array.isArray(flashRes.data) && flashRes.data.length > 0) {
        setSbFlashSales(
          flashRes.data.map((s) => ({
            id: String(s.id),
            title: String(s.title || ''),
            badgeText: s.badge_text ? String(s.badge_text) : undefined,
            description: String(s.description || ''),
            targetType: s.target_type === 'product' ? 'product' : 'package',
            targetId: String(s.target_id || ''),
            targetName: String(s.target_name || ''),
            targetImageUrl: s.target_image_url ? String(s.target_image_url) : undefined,
            originalPriceNgn: Number(s.original_price_ngn) || 0,
            flashPriceNgn: Number(s.flash_price_ngn) || 0,
            maxBuyers: Number(s.max_buyers) || 1,
            claimedCount: Number(s.claimed_count) || 0,
            claimedUserIds: Array.isArray(s.claimed_user_ids)
              ? s.claimed_user_ids.map((id: unknown) => String(id))
              : [],
            isActive: Boolean(s.is_active),
            status: (s.status || 'ACTIVE') as FlashSale['status'],
            endsAt: s.ends_at ? String(s.ends_at) : undefined,
            createdBy: s.created_by ? String(s.created_by) : undefined,
            createdAt: s.created_at,
            updatedAt: s.updated_at,
          }))
        );
      }

      if (!settingsRes.error && settingsRes.data) {
        const s = settingsRes.data as Record<string, unknown>;
        const hero = (s.hero_config && typeof s.hero_config === 'object'
          ? s.hero_config
          : {}) as Record<string, unknown>;
        if (s.bank_account_number || s.instalment_terms) {
          const mapped = normalizeStoreSettings({
            id: 'storeConfig',
            allowedDurations: Array.isArray(s.allowed_durations)
              ? s.allowed_durations.map((n) => Number(n))
              : undefined,
            defaultInitialDepositPercent: Number.isFinite(Number(s.default_initial_deposit_percent))
              ? Number(s.default_initial_deposit_percent)
              : 0,
            defaultAdminChargePercent: Number.isFinite(Number(s.default_admin_charge_percent))
              ? Number(s.default_admin_charge_percent)
              : 0,
            monthlyMarkupPercent: Number.isFinite(Number(s.monthly_markup_percent))
              ? Number(s.monthly_markup_percent)
              : 0,
            instalmentPricingConfig: normalizePricingConfig(
              (s.instalment_pricing_config || null) as StoreSetting['instalmentPricingConfig']
            ),
            minProductInstalmentNgn: Number.isFinite(Number(s.min_product_instalment_ngn))
              ? Number(s.min_product_instalment_ngn)
              : 100000,
            gracePeriodDays: Number.isFinite(Number(s.grace_period_days))
              ? Number(s.grace_period_days)
              : 0,
            autoPaymentReminders: s.auto_payment_reminders !== false,
            reminderDaysBeforeDue: Number.isFinite(Number(s.reminder_days_before_due))
              ? Number(s.reminder_days_before_due)
              : 3,
            paymentReminderTemplate: s.payment_reminder_template
              ? String(s.payment_reminder_template)
              : undefined,
            bankName: String(s.bank_name || DEFAULT_STORE_SETTINGS.bankName),
            bankAccountName: String(
              s.bank_account_name || DEFAULT_STORE_SETTINGS.bankAccountName
            ),
            bankAccountNumber: String(
              s.bank_account_number || DEFAULT_STORE_SETTINGS.bankAccountNumber
            ),
            supportPhone: s.support_phone ? String(s.support_phone) : undefined,
            supportWhatsApp: s.support_whatsapp ? String(s.support_whatsapp) : undefined,
            supportEmail: s.support_email ? String(s.support_email) : undefined,
            companyTagline: s.company_tagline ? String(s.company_tagline) : undefined,
            socialLinks: Array.isArray(s.social_links)
              ? (s.social_links as StoreSetting['socialLinks'])
              : undefined,
            branches: Array.isArray(s.branches)
              ? (s.branches as StoreSetting['branches'])
              : undefined,
            instalmentTerms: s.instalment_terms ? String(s.instalment_terms) : '',
            warrantyPolicy: s.warranty_policy ? String(s.warranty_policy) : '',
            returnPolicy: s.return_policy ? String(s.return_policy) : '',
            privacyPolicy: s.privacy_policy ? String(s.privacy_policy) : '',
            termsAndConditions: s.terms_and_conditions ? String(s.terms_and_conditions) : '',
            autoHappyNewMonth: s.auto_happy_new_month !== false,
            happyNewMonthMessage: s.happy_new_month_message
              ? String(s.happy_new_month_message)
              : undefined,
            lastNewMonthSent: s.last_new_month_sent ? String(s.last_new_month_sent) : undefined,
            logoUrl: s.logo_url ? String(s.logo_url) : undefined,
            faviconUrl: s.favicon_url ? String(s.favicon_url) : undefined,
            appIconUrl: s.app_icon_url ? String(s.app_icon_url) : undefined,
            heroBadgeText: hero.heroBadgeText ? String(hero.heroBadgeText) : undefined,
            heroEyebrowText: hero.heroEyebrowText ? String(hero.heroEyebrowText) : undefined,
            heroTitleText: hero.heroTitleText ? String(hero.heroTitleText) : undefined,
            heroMainImageUrl: hero.heroMainImageUrl ? String(hero.heroMainImageUrl) : undefined,
            heroThumbOneUrl: hero.heroThumbOneUrl ? String(hero.heroThumbOneUrl) : undefined,
            heroThumbOneAlt: hero.heroThumbOneAlt ? String(hero.heroThumbOneAlt) : undefined,
            heroThumbTwoUrl: hero.heroThumbTwoUrl ? String(hero.heroThumbTwoUrl) : undefined,
            heroThumbTwoAlt: hero.heroThumbTwoAlt ? String(hero.heroThumbTwoAlt) : undefined,
            heroMetricOneLabel: hero.heroMetricOneLabel
              ? String(hero.heroMetricOneLabel)
              : undefined,
            heroMetricOneValue: hero.heroMetricOneValue
              ? String(hero.heroMetricOneValue)
              : undefined,
            heroMetricTwoLabel: hero.heroMetricTwoLabel
              ? String(hero.heroMetricTwoLabel)
              : undefined,
            heroMetricTwoValue: hero.heroMetricTwoValue
              ? String(hero.heroMetricTwoValue)
              : undefined,
            heroMetricThreeLabel: hero.heroMetricThreeLabel
              ? String(hero.heroMetricThreeLabel)
              : undefined,
            heroMetricThreeValue: hero.heroMetricThreeValue
              ? String(hero.heroMetricThreeValue)
              : undefined,
            autoWhatsAppWelcome: s.auto_whatsapp_welcome !== false,
            whatsAppProvider: (s.whatsapp_provider ||
              'meta_cloud') as StoreSetting['whatsAppProvider'],
            whatsAppPhoneNumberId: s.whatsapp_phone_number_id
              ? String(s.whatsapp_phone_number_id)
              : undefined,
            whatsAppSenderId: s.whatsapp_sender_id ? String(s.whatsapp_sender_id) : undefined,
            whatsAppWelcomeTemplate: s.whatsapp_welcome_template
              ? String(s.whatsapp_welcome_template)
              : undefined,
          });
          setStoreSettings(mapped);
          setSettingsDocExists(true);
          setSettingsLoadedFromServer(true);
          setHasLoadedSettings(true);
        }
      }
    } catch {
      // Fall back smoothly to Firebase public storefront or seed defaults
    }
  }, [supabaseSchemaReady]);

  useEffect(() => {
    void ensureSupabaseConfigured().then((ok) => {
      if (ok) void loadSupabasePublicCatalog();
    });
    const unsubCfg = subscribeSupabaseConfig(() => {
      void loadSupabasePublicCatalog();
    });
    return () => {
      unsubCfg();
    };
  }, [loadSupabasePublicCatalog]);

  // Permanent public Firestore subscriptions (keeps live catalog visible while PostgreSQL tables are empty/pending)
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
        if (snap.exists()) {
          setSettingsDocExists(true);
          const merged = normalizeStoreSettings(snap.data() as StoreSetting);
          setStoreSettings((prev) => (settingsLoadedFromServer ? prev : merged));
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
  }, [settingsLoadedFromServer]);

  // Optional Firestore staff overlay (only attaches if Firebase Auth currentUser also exists)
  useEffect(() => {
    if (!authReady || !isStaff || !auth.currentUser) {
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

  // Load signed-in customer's orders, payments, refunds, notifications, and private special packages from Supabase
  const loadCustomerSupabaseData = useCallback(async () => {
    if (!authReady || !user || !supabase || !supabaseSchemaReady || !profileId) {
      if (!authReady || !user) {
        setCustomerOrders([]);
        setCustomerPayments([]);
        setCustomerRefunds([]);
        setCustomerNotifications([]);
        setUserSpecialPackages([]);
      }
      return;
    }

    try {
      const [ordersRes, payRes, refundRes, notifRes, specPkgRes] = await Promise.all([
        supabase
          .from('orders')
          .select(
            '*, order_items(*), instalment_plans(*), instalment_payments(*), delivery_records(*), installation_bookings(*)'
          )
          .eq('user_id', profileId)
          .order('created_at', { ascending: false }),
        supabase
          .from('payment_transactions')
          .select('*')
          .eq('user_id', profileId)
          .order('created_at', { ascending: false }),
        supabase
          .from('refund_requests')
          .select('*')
          .eq('user_id', profileId)
          .order('created_at', { ascending: false }),
        supabase
          .from('notifications')
          .select('*')
          .eq('user_id', profileId)
          .order('created_at', { ascending: false }),
        supabase
          .from('solar_packages')
          .select('*')
          .eq('assigned_user_id', profileId)
          .order('updated_at', { ascending: false }),
      ]);

      if (!ordersRes.error && Array.isArray(ordersRes.data)) {
        setCustomerOrders(
          ordersRes.data.map((r) => mapSupabaseOrderRow(r as Record<string, unknown>))
        );
      }
      if (!payRes.error && Array.isArray(payRes.data)) {
        setCustomerPayments(
          payRes.data.map((r) => mapSupabasePaymentRow(r as Record<string, unknown>))
        );
      }
      if (!refundRes.error && Array.isArray(refundRes.data)) {
        setCustomerRefunds(
          refundRes.data.map((r) => mapSupabaseRefundRow(r as Record<string, unknown>))
        );
      }
      if (!notifRes.error && Array.isArray(notifRes.data)) {
        setCustomerNotifications(
          notifRes.data.map((r) => mapSupabaseNotificationRow(r as Record<string, unknown>))
        );
      }
      if (!specPkgRes.error && Array.isArray(specPkgRes.data)) {
        setUserSpecialPackages(
          specPkgRes.data
            .map((r) => mapSupabasePackageRow(r as Record<string, unknown>))
            .filter((p) => !p.isDemo)
        );
      }

      if (isStaff) {
        const auditRes = await supabase
          .from('pricing_rate_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(30);
        if (!auditRes.error && Array.isArray(auditRes.data)) {
          setPricingAuditLogs(
            auditRes.data.map((row: Record<string, unknown>) => ({
              id: String(row.id),
              actorProfileId: row.actor_profile_id ? String(row.actor_profile_id) : undefined,
              actorEmail: String(row.actor_email || ''),
              actorRole: String(row.actor_role || ''),
              previousConfig: (row.previous_config || null) as PricingRateAuditLog['previousConfig'],
              newConfig: normalizePricingConfig(
                (row.new_config || null) as PricingRateAuditLog['newConfig']
              ),
              changeSummary: String(row.change_summary || ''),
              createdAt: row.created_at,
            }))
          );
        }
      } else {
        setPricingAuditLogs([]);
      }
    } catch {
      // Keep UI resilient even if network hiccups
    }
  }, [authReady, user, supabaseSchemaReady, profileId, isStaff]);

  useEffect(() => {
    void loadCustomerSupabaseData();

    const onRefresh = () => {
      void loadCustomerSupabaseData();
      void loadSupabasePublicCatalog();
    };
    window.addEventListener('offnot-refresh-store', onRefresh);
    return () => window.removeEventListener('offnot-refresh-store', onRefresh);
  }, [loadCustomerSupabaseData, loadSupabasePublicCatalog]);

  // Realtime listener for customer's Supabase rows when schema is ready
  useEffect(() => {
    if (!authReady || !user || !supabase || !supabaseSchemaReady || !profileId) return;

    const channel = supabase
      .channel(`offnot_customer_${profileId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orders', filter: `user_id=eq.${profileId}` },
        () => void loadCustomerSupabaseData()
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payment_transactions',
          filter: `user_id=eq.${profileId}`,
        },
        () => void loadCustomerSupabaseData()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${profileId}` },
        () => void loadCustomerSupabaseData()
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'refund_requests',
          filter: `user_id=eq.${profileId}`,
        },
        () => void loadCustomerSupabaseData()
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [authReady, user, supabaseSchemaReady, profileId, loadCustomerSupabaseData]);

  const firestoreProducts =
    sbProducts && sbProducts.length > 0 ? sbProducts : staffProducts ?? publicProducts;
  const firestorePackages =
    sbPackages && sbPackages.length > 0 ? sbPackages : staffPackages ?? publicPackages;
  const firestoreBanners =
    sbBanners && sbBanners.length > 0 ? sbBanners : staffBanners ?? publicBanners;
  const reviews = sbReviews && sbReviews.length > 0 ? sbReviews : staffReviews ?? publicReviews;
  const effectiveFeaturedDocs =
    sbFeaturedDocs && sbFeaturedDocs.length > 0 ? sbFeaturedDocs : featuredSectionDocs;
  const effectiveFlashSales =
    sbFlashSales && sbFlashSales.length > 0 ? sbFlashSales : staffFlashSales ?? publicFlashSales;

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
      !auth.currentUser ||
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
    ? userSpecialPackages.filter(
        (sp) =>
          !sp.assignedUserId ||
          sp.assignedUserId === user.uid ||
          (profileId && sp.assignedUserId === profileId)
      )
    : [];

  const staffSpecialPackages = firestorePackages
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
    const cleanName = sanitizeSingleLine(data.name, 120);
    const cleanEmail = sanitizeEmail(data.email).slice(0, 160);
    const cleanPhone = sanitizePhone(data.phone).slice(0, 32);
    const cleanBranch = sanitizeSingleLine(data.branch, 80);
    const cleanServiceType = sanitizeSingleLine(data.serviceType, 100);
    const cleanMessage = sanitizeText(data.message, 2000);

    try {
      const apiRes = await fetch('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          name: cleanName,
          email: cleanEmail,
          phone: cleanPhone,
          branch: cleanBranch,
          serviceType: cleanServiceType,
          message: cleanMessage,
        }),
      });
      if (apiRes.ok) {
        return;
      }
      const errJson = (await apiRes.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
      };
      if (apiRes.status >= 400 && apiRes.status < 500 && errJson.message) {
        throw new Error(errJson.message);
      }
    } catch (apiErr) {
      if (apiErr instanceof Error && !apiErr.message.includes('Failed to fetch')) {
        throw apiErr;
      }
    }

    await ensureSupabaseConfigured();
    if (supabase && supabaseSchemaReady) {
      const { error } = await supabase.from('inquiries').insert({
        id,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        branch: cleanBranch,
        service_type: cleanServiceType,
        message: cleanMessage,
        status: 'NEW',
      });
      if (!error) return;
      if (!isSupabaseSchemaMissingError(error)) {
        throw new Error(error.message);
      }
    }

    throw new Error(
      'Unable to submit your inquiry right now. Please try WhatsApp support or try again shortly.'
    );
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
    const cleanEmail = sanitizeEmail(params.recipientEmail).slice(0, 160);
    const cleanPhone = sanitizePhone(params.recipientPhone || '').slice(0, 32);
    const cleanTitle = sanitizeSingleLine(params.title, 160);
    const cleanMessage = sanitizeText(params.message, 1500);
    const cleanType = sanitizeSingleLine(params.type, 80);

    try {
      const idToken = await user?.getIdToken().catch(() => null);
      if (idToken) {
        const res = await fetch('/api/notifications/send', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            recipientEmail: cleanEmail,
            recipientPhone: cleanPhone,
            subject: `[OFFNOT ENERGY] ${cleanTitle}`,
            message: cleanMessage,
            type: cleanType,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { status?: string };
          if (json.status === 'SENT') status = 'SENT';
        }
      }
    } catch {
      // continue to log notification
    }

    const id = `notif_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const resolvedSupabaseUserId = UUID_REGEX.test(params.userId)
      ? params.userId
      : profileId || null;

    if (supabase && supabaseSchemaReady && resolvedSupabaseUserId) {
      try {
        await supabase.from('notifications').insert({
          id,
          user_id: resolvedSupabaseUserId,
          recipient_email: cleanEmail,
          recipient_phone: cleanPhone,
          type: cleanType,
          title: cleanTitle,
          message: cleanMessage,
          channel: status === 'SENT' ? 'email' : 'in_app',
          status,
          is_read: false,
          order_id: sanitizeSingleLine(params.orderId || '', 128) || null,
        });
        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
        return;
      } catch {
        // swallow non-fatal notification log noise
      }
    }

    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'notifications', id), {
          id,
          userId: params.userId,
          recipientEmail: cleanEmail,
          recipientPhone: cleanPhone,
          type: cleanType,
          title: cleanTitle,
          message: cleanMessage,
          channel: status === 'SENT' ? 'email' : 'in_app',
          status,
          isRead: false,
          orderId: sanitizeSingleLine(params.orderId || '', 128),
          createdAt: serverTimestamp(),
        });
      } catch {
        // swallow non-fatal log failure
      }
    }
  }

  async function claimFlashSaleSlot(
    saleId: string,
    claimerUid: string
  ): Promise<{ claimed: boolean; reason?: string }> {
    if (!saleId || !claimerUid) {
      return { claimed: false, reason: 'Missing flash sale or user ID.' };
    }
    if (!auth.currentUser) {
      return { claimed: true };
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
  const flashSales = effectiveFlashSales;
  const nowIso = new Date().toISOString();
  const activeFlashSales = effectiveFlashSales.filter((sale) => {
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
      : sanitizeAssetImageUrl(rawLogoUrl, DEFAULT_LOGO_URL);
  const rawFaviconUrl = storeSettings.faviconUrl?.trim();
  const faviconUrl =
    !rawFaviconUrl ||
    rawFaviconUrl === LEGACY_DEFAULT_LOGO_URL ||
    rawFaviconUrl === LEGACY_SLOW_LOGO_URL
      ? DEFAULT_FAVICON_URL
      : sanitizeAssetImageUrl(rawFaviconUrl, DEFAULT_FAVICON_URL);
  const rawAppIconUrl = storeSettings.appIconUrl?.trim();
  const appIconUrl =
    !rawAppIconUrl ||
    rawAppIconUrl === '/pwa-512x512.png' ||
    rawAppIconUrl === LEGACY_SLOW_LOGO_URL
      ? DEFAULT_APP_ICON_URL
      : sanitizeAssetImageUrl(rawAppIconUrl, DEFAULT_APP_ICON_URL);
  const featuredSectionImages: Record<string, string> = {
    ...DEFAULT_FEATURED_SECTION_IMAGES,
  };
  for (const item of effectiveFeaturedDocs) {
    if (item?.key && item?.imageUrl?.trim()) {
      featuredSectionImages[item.key] = sanitizeAssetImageUrl(
        item.imageUrl,
        featuredSectionImages[item.key] || DEFAULT_LOGO_URL
      );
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
        pricingAuditLogs,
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
