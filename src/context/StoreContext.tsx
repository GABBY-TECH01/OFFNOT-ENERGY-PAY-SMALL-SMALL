import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ensureSupabaseConfigured,
  hasPublicConfigFetchFailed,
  isSupabaseHydrationPending,
  isSupabaseSchemaMissingError,
  refreshSupabaseRuntimeConfig,
  subscribeSupabaseConfig,
  supabase,
} from '../lib/supabase';
import {
  PRODUCT_CATEGORIES,
  type BannerSlide,
  type FeaturedSectionConfig,
  type FlashSale,
  type GatewayConfig,
  type InstalmentScheduleItem,
  type ItemInstalmentConfig,
  type NotificationLog,
  type Order,
  type OrderItem,
  type PageRoute,
  type PaymentRecord,
  type PricingRateAuditLog,
  type Product,
  type ProductCategory,
  type RefundRequest,
  type Review,
  type SolarPackage,
  type StoreSetting,
  type StoreStatus,
} from '../types';
import { normalizePricingConfig } from '../shared/instalmentPricing';
import { normalizeDeliveryZones } from '../shared/deliveryZones';
import {
  DEFAULT_REFUND_POLICY_SUMMARY,
  DEFAULT_REFUND_REASONS,
  maskVerifierIdentity,
  normalizeCustomerBranches,
} from '../utils/branches';
import {
  DEFAULT_APP_ICON_URL,
  DEFAULT_FAVICON_URL,
  DEFAULT_FEATURED_SECTION_IMAGES,
  DEFAULT_LOGO_URL,
  DEFAULT_STORE_SETTINGS,
  OFFNOT_PACKAGES,
  OFFNOT_PRODUCTS,
} from '../utils/seedData';
import {
  normalizeGalleryImageList,
  sanitizeAssetImageUrl,
  sanitizeCatalogImageUrl,
  sanitizeEmail,
  sanitizePhone,
  sanitizeSingleLine,
  sanitizeText,
} from '../utils/sanitize';
import { useAuth } from './AuthContext';

const LEGACY_CACHE_KEYS = [
  'offnot_cache_settings_v1',
  'offnot_cache_banners_v1',
  'offnot_cache_products_v1',
  'offnot_cache_packages_v1',
  'offnot_cache_featured_v1',
];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    allowedDurations: Array.isArray(raw.allowedDurations)
      ? raw.allowedDurations
          .map((d) => Number(d))
          .filter((d) => Number.isInteger(d) && d >= 1 && d <= 12)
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
    deliveryZones: normalizeDeliveryZones(raw.deliveryZones),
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
    branches: normalizeCustomerBranches(raw.branches),
    refundReasons:
      Array.isArray(raw.refundReasons) && raw.refundReasons.length > 0
        ? raw.refundReasons.map((r) => String(r))
        : DEFAULT_REFUND_REASONS,
    refundPolicySummary: raw.refundPolicySummary || DEFAULT_REFUND_POLICY_SUMMARY,
    storeStatus:
      raw.storeStatus === 'LIVE' || raw.storeStatus === 'PAUSED'
        ? raw.storeStatus
        : 'PRE-LAUNCH',
    scheduledLaunchDate: raw.scheduledLaunchDate || DEFAULT_STORE_SETTINGS.scheduledLaunchDate,
    scheduledLaunchTime: raw.scheduledLaunchTime || DEFAULT_STORE_SETTINGS.scheduledLaunchTime,
    scheduledLaunchEnabled: Boolean(raw.scheduledLaunchEnabled),
    launchAnnouncement: raw.launchAnnouncement || DEFAULT_STORE_SETTINGS.launchAnnouncement,
    publishedAt: raw.publishedAt,
    publishedBy: raw.publishedBy ? 'OFFNOT ENERGY' : undefined,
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
  const rawGallery = normalizeGalleryImageList(row.image_url, row.gallery_images);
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
    imageUrl: rawGallery[0] || sanitizeCatalogImageUrl(row.image_url, ''),
    galleryImages: rawGallery,
    warranty: row.warranty ? String(row.warranty) : '',
    allowInstalment: row.allow_instalment !== false,
    requiresInstallation: Boolean(row.requires_installation),
    instalmentConfig:
      row.instalment_config && typeof row.instalment_config === 'object'
        ? (row.instalment_config as ItemInstalmentConfig)
        : null,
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
  const rawGallery = normalizeGalleryImageList(row.image_url, row.gallery_images);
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
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    requiresInstallation: row.requires_installation !== false,
    instalmentConfig:
      row.instalment_config && typeof row.instalment_config === 'object'
        ? (row.instalment_config as ItemInstalmentConfig)
        : null,
    initialDepositPercent:
      row.initial_deposit_percent !== null && row.initial_deposit_percent !== undefined
        ? Number(row.initial_deposit_percent)
        : 0,
    adminChargePercent:
      row.admin_charge_percent !== null && row.admin_charge_percent !== undefined
        ? Number(row.admin_charge_percent)
        : 0,
    imageUrl: rawGallery[0] || sanitizeCatalogImageUrl(row.image_url, ''),
    galleryImages: rawGallery,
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
    paymentVerificationStatus: (row.payment_verification_status ||
      (row.payment_status === 'FULLY_PAID'
        ? 'VERIFIED'
        : row.payment_status === 'PARTIALLY_PAID'
          ? 'PARTIALLY_VERIFIED'
          : 'PENDING')) as Order['paymentVerificationStatus'],
    orderStatus: (row.order_status || 'AWAITING_PAYMENT') as Order['orderStatus'],
    deliveryAuthorized: Boolean(row.delivery_authorized),
    fulfilmentType: (row.fulfilment_type ||
      (row.order_type === 'package_order'
        ? 'INSTALLATION'
        : !String(row.delivery_address || '').trim() ||
            String(row.delivery_address || '').toLowerCase().includes('branch pickup')
          ? 'BRANCH_PICKUP'
          : 'DELIVERY')) as Order['fulfilmentType'],
    requiresInstallation:
      row.requires_installation !== null && row.requires_installation !== undefined
        ? Boolean(row.requires_installation)
        : row.order_type === 'package_order',
    collectionBranchId: row.collection_branch_id ? String(row.collection_branch_id) : undefined,
    collectionBranchName: row.collection_branch_name ? String(row.collection_branch_name) : undefined,
    collectionBranchPhone: row.collection_branch_phone
      ? String(row.collection_branch_phone)
      : undefined,
    collectionBranchAddress: row.collection_branch_address
      ? String(row.collection_branch_address)
      : undefined,
    preferredFulfilmentDate: row.preferred_fulfilment_date
      ? String(row.preferred_fulfilment_date)
      : undefined,
    siteSurveyNotes: row.site_survey_notes ? String(row.site_survey_notes) : undefined,
    primaryReceiptNumber: row.primary_receipt_number
      ? String(row.primary_receipt_number)
      : undefined,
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
  const status = (row.status || 'PENDING_VERIFICATION') as PaymentRecord['status'];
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
    status,
    instalmentNumber:
      row.instalment_number !== null && row.instalment_number !== undefined
        ? Number(row.instalment_number)
        : undefined,
    verifiedBy: maskVerifierIdentity(row.verified_by, status === 'VERIFIED'),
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
    processedBy: row.processed_by
      ? maskVerifierIdentity(row.processed_by, row.status === 'REFUNDED')
      : undefined,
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
    isRead: Boolean(row.is_read) || Boolean(row.read) || Boolean(row.read_at),
    readAt: row.read_at ? String(row.read_at) : undefined,
    createdAt: row.created_at,
  };
}

interface StoreContextValue {
  products: Product[];
  packages: SolarPackage[];
  categories: string[];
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
  unreadNotificationCount: number;
  markNotificationsRead: (ids?: string[]) => Promise<void>;
  pricingAuditLogs: PricingRateAuditLog[];
  gatewayConfig: GatewayConfig;
  loadingCatalog: boolean;
  loadingProducts: boolean;
  loadingPackages: boolean;
  loadingCategories: boolean;
  loadingReviews: boolean;
  loadingSettings: boolean;
  loadingLaunchState: boolean;
  initialStoreReady: boolean;
  settingsLoadedFromServer: boolean;
  loadingBanners: boolean;
  usingDemoCatalog: boolean;
  isUsingFallbackCatalog: boolean;
  catalogError: string | null;
  productsError: boolean;
  packagesError: boolean;
  categoriesError: boolean;
  bannersError: boolean;
  settingsError: boolean;
  retryingCatalog: boolean;
  lastCatalogSyncAt: number | null;
  retryCatalogLoad: () => Promise<void>;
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
  const { user, profileId, isStaff, authReady, supabaseSchemaReady } = useAuth();

  const [sbProducts, setSbProducts] = useState<Product[]>([]);
  const [sbPackages, setSbPackages] = useState<SolarPackage[]>([]);
  const [sbCategories, setSbCategories] = useState<string[]>([]);
  const [sbBanners, setSbBanners] = useState<BannerSlide[]>([]);
  const [sbFeaturedDocs, setSbFeaturedDocs] = useState<FeaturedSectionConfig[]>([]);
  const [sbReviews, setSbReviews] = useState<Review[]>([]);
  const [sbFlashSales, setSbFlashSales] = useState<FlashSale[]>([]);
  const [userSpecialPackages, setUserSpecialPackages] = useState<SolarPackage[]>([]);

  const [hasLoadedProducts, setHasLoadedProducts] = useState(false);
  const [hasLoadedPackages, setHasLoadedPackages] = useState(false);
  const [hasLoadedCategories, setHasLoadedCategories] = useState(false);
  const [hasLoadedReviews, setHasLoadedReviews] = useState(false);
  const [hasConfirmedProducts, setHasConfirmedProducts] = useState(false);
  const [hasConfirmedPackages, setHasConfirmedPackages] = useState(false);
  const [productsError, setProductsError] = useState(false);
  const [packagesError, setPackagesError] = useState(false);
  const [categoriesError, setCategoriesError] = useState(false);
  const [bannersError, setBannersError] = useState(false);
  const [settingsError, setSettingsError] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [retryingCatalog, setRetryingCatalog] = useState(false);
  const [lastCatalogSyncAt, setLastCatalogSyncAt] = useState<number | null>(null);
  const [hasLoadedPublicSettings, setHasLoadedPublicSettings] = useState(false);
  const [launchStateReady, setLaunchStateReady] = useState(false);
  const [settingsLoadedFromServer, setSettingsLoadedFromServer] = useState(false);
  const [hasLoadedBanners, setHasLoadedBanners] = useState(false);
  const initialCatalogLoadedRef = useRef(false);
  const lastLoadedStaffModeRef = useRef<boolean | null>(null);
  const lastCatalogFetchAtRef = useRef<number>(0);
  const catalogRequestSeqRef = useRef(0);
  const customerRequestSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const realtimeHealthyRef = useRef(true);
  const pendingReadNotifIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [storeSettings, setStoreSettings] = useState<StoreSetting>(() =>
    normalizeStoreSettings(null)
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
    bankTransferEnabled: false,
    emailConfigured: false,
    emailProvider: 'none',
    resendConfigured: false,
    smtpConfigured: false,
    smsConfigured: false,
    whatsappConfigured: false,
    mapsConfigured: Boolean(import.meta.env.VITE_GOOGLE_MAPS_API_KEY),
    supabaseConfigured: false,
    supabaseSecretPresent: false,
    mode: 'sandbox',
  });

  // Purge legacy localStorage and IndexedDB catalog caches on startup so stale snapshots never flash
  useEffect(() => {
    try {
      for (const key of LEGACY_CACHE_KEYS) {
        localStorage.removeItem(key);
      }
      if (typeof indexedDB !== 'undefined') {
        indexedDB.deleteDatabase('offnot-fast-cache');
      }
    } catch {
      // ignore storage cleanup failure in restricted frames
    }
  }, []);

  // Fast launch-state bootstrap so public waitlist/storefront opens immediately without waiting on heavy catalog queries
  useEffect(() => {
    let cancelled = false;
    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) {
        setLaunchStateReady(true);
      }
    }, 1200);

    const loadFastLaunchState = async () => {
      const delays = [1500, 3000];
      for (let i = 0; i < delays.length; i++) {
        const controller = new AbortController();
        const t = window.setTimeout(() => controller.abort(), delays[i]);
        try {
          const res = await fetch('/api/store/launch-state', {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (res.ok) {
            const data = (await res.json()) as {
              storeStatus?: StoreStatus;
              scheduledLaunchDate?: string;
              scheduledLaunchTime?: string;
              scheduledLaunchEnabled?: boolean;
              launchAnnouncement?: string;
              publishedAt?: string;
            };
            if (!cancelled && data.storeStatus) {
              setStoreSettings((prev) =>
                normalizeStoreSettings({
                  ...prev,
                  storeStatus: data.storeStatus,
                  scheduledLaunchDate: data.scheduledLaunchDate || prev.scheduledLaunchDate,
                  scheduledLaunchTime: data.scheduledLaunchTime || prev.scheduledLaunchTime,
                  scheduledLaunchEnabled:
                    typeof data.scheduledLaunchEnabled === 'boolean'
                      ? data.scheduledLaunchEnabled
                      : prev.scheduledLaunchEnabled,
                  launchAnnouncement: data.launchAnnouncement || prev.launchAnnouncement,
                  publishedAt: data.publishedAt || prev.publishedAt,
                })
              );
              setLaunchStateReady(true);
              return;
            }
          }
        } catch {
          // retry quickly before falling back
        } finally {
          window.clearTimeout(t);
        }
        if (i < delays.length - 1) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      if (!cancelled) {
        setLaunchStateReady(true);
      }
    };

    void loadFastLaunchState();

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, []);

  const loadGatewayConfig = useCallback(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch('/api/payments/config', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as GatewayConfig;
          if (data) {
            setGatewayConfig(data);
            if (Array.isArray(data.deliveryZones) && data.deliveryZones.length > 0) {
              setStoreSettings((prev) =>
                normalizeStoreSettings({
                  ...prev,
                  deliveryZones: data.deliveryZones,
                })
              );
            }
          }
          return;
        }
      } catch {
        // retry once
      } finally {
        window.clearTimeout(timer);
      }
    }
  }, []);

  // Load safe payment & gateway config from backend
  useEffect(() => {
    void loadGatewayConfig();
  }, [loadGatewayConfig]);

  // Load live public catalog & settings directly from Supabase with per-query timeouts, stale-response guard, and transient retry
  const loadSupabasePublicCatalog = useCallback(
    async (attempt = 0) => {
      const reqId = ++catalogRequestSeqRef.current;
      lastCatalogFetchAtRef.current = Date.now();
      if (!supabase && (isSupabaseHydrationPending() || hasPublicConfigFetchFailed())) {
        await ensureSupabaseConfigured();
      }
      if (!mountedRef.current || reqId !== catalogRequestSeqRef.current) return;

      const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (!supabase && (offlineNow || hasPublicConfigFetchFailed())) {
        setProductsError(true);
        setPackagesError(true);
        setCategoriesError(true);
        setBannersError(true);
        setSettingsError(true);
        setCatalogError('Unable to connect to the store right now. Please try again.');
        setHasLoadedProducts(true);
        setHasLoadedPackages(true);
        setHasLoadedCategories(true);
        setHasLoadedReviews(true);
        setHasLoadedBanners(true);
        setHasLoadedPublicSettings(true);
        setLaunchStateReady(true);
        return;
      }

      if (!supabase || !supabaseSchemaReady) {
        setHasLoadedProducts(true);
        setHasLoadedPackages(true);
        setHasLoadedCategories(true);
        setHasLoadedReviews(true);
        setHasLoadedBanners(true);
        setHasLoadedPublicSettings(true);
        setLaunchStateReady(true);
        return;
      }

      const withQueryTimeout = <T,>(promise: PromiseLike<T>, ms = 6000): Promise<T> =>
        new Promise<T>((resolve, reject) => {
          const timer = window.setTimeout(() => reject(new Error('Query timeout')), ms);
          Promise.resolve(promise).then(
            (val) => {
              window.clearTimeout(timer);
              resolve(val);
            },
            (err) => {
              window.clearTimeout(timer);
              reject(err);
            }
          );
        });

      try {
        const [
          prodSettled,
          pkgSettled,
          catSettled,
          bannerSettled,
          featSettled,
          revSettled,
          flashSettled,
          settingsSettled,
        ] = await Promise.allSettled([
          withQueryTimeout(
            supabase
              .from('products')
              .select('*, inventory(stock_quantity, low_stock_threshold)')
              .order('created_at', { ascending: true })
          ),
          withQueryTimeout(
            supabase.from('solar_packages').select('*').order('price_ngn', { ascending: true })
          ),
          withQueryTimeout(
            supabase
              .from('product_categories')
              .select('id, name, is_active, sort_order')
              .eq('is_active', true)
              .order('sort_order', { ascending: true })
          ),
          withQueryTimeout(
            supabase.from('banners').select('*').order('sort_order', { ascending: true })
          ),
          withQueryTimeout(supabase.from('featured_sections').select('*')),
          withQueryTimeout(
            supabase.from('reviews').select('*').order('created_at', { ascending: false })
          ),
          withQueryTimeout(
            supabase
              .from('flash_sales')
              .select(
                user?.uid
                  ? 'id,title,badge_text,description,target_type,target_id,target_name,target_image_url,original_price_ngn,flash_price_ngn,max_buyers,claimed_count,claimed_user_ids,is_active,status,ends_at,created_at,updated_at'
                  : 'id,title,badge_text,description,target_type,target_id,target_name,target_image_url,original_price_ngn,flash_price_ngn,max_buyers,claimed_count,is_active,status,ends_at,created_at,updated_at'
              )
          ),
          withQueryTimeout(
            supabase.from('store_settings').select('*').eq('id', 'storeConfig').maybeSingle()
          ),
        ]);

        if (!mountedRef.current || reqId !== catalogRequestSeqRef.current) return;

        const prodRes = prodSettled.status === 'fulfilled' ? prodSettled.value : null;
        const pkgRes = pkgSettled.status === 'fulfilled' ? pkgSettled.value : null;
        const catRes = catSettled.status === 'fulfilled' ? catSettled.value : null;
        const bannerRes = bannerSettled.status === 'fulfilled' ? bannerSettled.value : null;
        const featRes = featSettled.status === 'fulfilled' ? featSettled.value : null;
        const revRes = revSettled.status === 'fulfilled' ? revSettled.value : null;
        const flashRes = flashSettled.status === 'fulfilled' ? flashSettled.value : null;
        const settingsRes = settingsSettled.status === 'fulfilled' ? settingsSettled.value : null;

        const prodFailed = prodSettled.status === 'rejected' || Boolean(prodRes?.error);
        const pkgFailed = pkgSettled.status === 'rejected' || Boolean(pkgRes?.error);
        const catFailed = catSettled.status === 'rejected' || Boolean(catRes?.error);
        const bannerFailed = bannerSettled.status === 'rejected' || Boolean(bannerRes?.error);
        const settingsFailed = settingsSettled.status === 'rejected' || Boolean(settingsRes?.error);

        const sawInvalidApiKeyErr = [prodRes?.error, pkgRes?.error, settingsRes?.error].some((e) =>
          String((e as { message?: unknown } | undefined)?.message || '')
            .toLowerCase()
            .includes('invalid api key')
        );

        const canAutoRetry =
          attempt === 0 &&
          (prodFailed || pkgFailed || settingsFailed || sawInvalidApiKeyErr) &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);

        if (canAutoRetry) {
          if (sawInvalidApiKeyErr) {
            await refreshSupabaseRuntimeConfig();
          }
          await new Promise((r) => setTimeout(r, sawInvalidApiKeyErr ? 250 : 650));
          if (mountedRef.current && reqId === catalogRequestSeqRef.current) {
            await loadSupabasePublicCatalog(1);
          }
          return;
        }

        setProductsError(prodFailed);
        setPackagesError(pkgFailed);
        setCategoriesError(catFailed);
        setBannersError(bannerFailed);
        setSettingsError(settingsFailed);

        if (prodRes && !prodRes.error && Array.isArray(prodRes.data)) {
          setSbProducts(
            prodRes.data.map((r) => mapSupabaseProductRow(r as Record<string, unknown>))
          );
          setHasConfirmedProducts(true);
        }

        if (pkgRes && !pkgRes.error && Array.isArray(pkgRes.data)) {
          setSbPackages(
            pkgRes.data.map((r) => mapSupabasePackageRow(r as Record<string, unknown>))
          );
          setHasConfirmedPackages(true);
        }

        if (catRes && !catRes.error && Array.isArray(catRes.data)) {
          const names = catRes.data
            .map((c) => String((c as { name?: unknown }).name || '').trim())
            .filter(Boolean);
          setSbCategories(names);
        }

        if (prodFailed || pkgFailed) {
          setCatalogError('Unable to connect to the store right now. Please try again.');
        } else {
          setCatalogError(null);
          setLastCatalogSyncAt(Date.now());
        }

        if (bannerRes && !bannerRes.error && Array.isArray(bannerRes.data)) {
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
        }

        if (featRes && !featRes.error && Array.isArray(featRes.data)) {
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

        if (revRes && !revRes.error && Array.isArray(revRes.data)) {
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

        if (flashRes && !flashRes.error && Array.isArray(flashRes.data)) {
          setSbFlashSales(
            (flashRes.data as unknown as Record<string, unknown>[]).map((s) => ({
              id: String(s.id || ''),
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
              claimedUserIds:
                user?.uid && Array.isArray(s.claimed_user_ids)
                  ? s.claimed_user_ids.map((id: unknown) => String(id))
                  : [],
              isActive: Boolean(s.is_active),
              status: (s.status || 'ACTIVE') as FlashSale['status'],
              endsAt: s.ends_at ? String(s.ends_at) : undefined,
              createdBy: undefined,
              createdAt: s.created_at,
              updatedAt: s.updated_at,
            }))
          );
        }

        if (settingsRes && !settingsRes.error && settingsRes.data) {
          const s = settingsRes.data as Record<string, unknown>;
          const hero = (s.hero_config && typeof s.hero_config === 'object'
            ? s.hero_config
            : {}) as Record<string, unknown>;
          const launchMeta = (hero._launchConfig && typeof hero._launchConfig === 'object'
            ? hero._launchConfig
            : {}) as Record<string, unknown>;
          const paymentMeta = (hero._paymentConfig && typeof hero._paymentConfig === 'object'
            ? hero._paymentConfig
            : {}) as Record<string, unknown>;
          const resolvedPricingConfig =
            s.instalment_pricing_config || hero._instalmentPricingConfig || null;
          if (
            s.bank_account_number ||
            s.instalment_terms ||
            resolvedPricingConfig ||
            s.store_status ||
            s.hero_config ||
            typeof s.bank_transfer_enabled === 'boolean'
          ) {
            const rawStatus = String(s.store_status || launchMeta.storeStatus || 'PRE-LAUNCH');
            const resolvedStatus: StoreStatus =
              rawStatus === 'LIVE' || rawStatus === 'PAUSED' ? rawStatus : 'PRE-LAUNCH';
            const resolvedBankTransferEnabled = Boolean(
              s.bank_transfer_enabled ?? paymentMeta.bankTransferEnabled ?? false
            );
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
                (resolvedPricingConfig ||
                  (Array.isArray(s.allowed_durations)
                    ? {
                        maxApprovedMonths: 12,
                        monthlyRates: Object.fromEntries(
                          Array.from({ length: 12 }, (_, idx) => {
                            const m = idx + 1;
                            return [
                              String(m),
                              {
                                percent: 0,
                                active: s.allowed_durations
                                  ? (s.allowed_durations as unknown[]).map(Number).includes(m)
                                  : true,
                              },
                            ];
                          })
                        ),
                        weeklyRates: {},
                      }
                    : null)) as StoreSetting['instalmentPricingConfig']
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
              bankTransferEnabled: resolvedBankTransferEnabled,
              deliveryZones: normalizeDeliveryZones(
                s.delivery_zones ?? hero._deliveryZones ?? undefined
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
              refundReasons: Array.isArray(s.refund_reasons)
                ? s.refund_reasons.map((r) => String(r))
                : Array.isArray(hero._refundReasons)
                  ? hero._refundReasons.map((r) => String(r))
                  : undefined,
              refundPolicySummary: s.refund_policy_summary
                ? String(s.refund_policy_summary)
                : hero._refundPolicySummary
                  ? String(hero._refundPolicySummary)
                  : undefined,
              storeStatus: resolvedStatus,
              scheduledLaunchDate: s.scheduled_launch_date
                ? String(s.scheduled_launch_date)
                : launchMeta.scheduledLaunchDate
                  ? String(launchMeta.scheduledLaunchDate)
                  : DEFAULT_STORE_SETTINGS.scheduledLaunchDate,
              scheduledLaunchTime: s.scheduled_launch_time
                ? String(s.scheduled_launch_time)
                : launchMeta.scheduledLaunchTime
                  ? String(launchMeta.scheduledLaunchTime)
                  : DEFAULT_STORE_SETTINGS.scheduledLaunchTime,
              scheduledLaunchEnabled: Boolean(
                s.scheduled_launch_enabled ?? launchMeta.scheduledLaunchEnabled
              ),
              launchAnnouncement: s.launch_announcement
                ? String(s.launch_announcement)
                : launchMeta.launchAnnouncement
                  ? String(launchMeta.launchAnnouncement)
                  : DEFAULT_STORE_SETTINGS.launchAnnouncement,
              publishedAt: s.published_at
                ? String(s.published_at)
                : launchMeta.publishedAt
                  ? String(launchMeta.publishedAt)
                  : undefined,
              publishedBy: 'OFFNOT ENERGY',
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
            setSettingsLoadedFromServer(true);
          }
        }
        initialCatalogLoadedRef.current = true;
      } catch {
        if (!mountedRef.current || reqId !== catalogRequestSeqRef.current) return;
        setProductsError(true);
        setPackagesError(true);
        setCatalogError('Unable to connect to the store right now. Please try again.');
      } finally {
        if (mountedRef.current && reqId === catalogRequestSeqRef.current) {
          setHasLoadedProducts(true);
          setHasLoadedPackages(true);
          setHasLoadedCategories(true);
          setHasLoadedReviews(true);
          setHasLoadedBanners(true);
          setHasLoadedPublicSettings(true);
          setLaunchStateReady(true);
        }
      }
    },
    [supabaseSchemaReady, user?.uid]
  );

  useEffect(() => {
    void ensureSupabaseConfigured().then(() => {
      void loadSupabasePublicCatalog();
    });
    const unsubCfg = subscribeSupabaseConfig(() => {
      if (!initialCatalogLoadedRef.current) {
        void loadSupabasePublicCatalog();
      }
    });
    return () => {
      unsubCfg();
    };
  }, [loadSupabasePublicCatalog]);

  // Reload catalog after auth settles only when staff privileges apply (for draft/unpublished items) or if initial load missed
  useEffect(() => {
    if (!authReady) return;
    if (
      !initialCatalogLoadedRef.current ||
      (isStaff && lastLoadedStaffModeRef.current !== true) ||
      (lastLoadedStaffModeRef.current === true && !isStaff)
    ) {
      lastLoadedStaffModeRef.current = isStaff;
      void loadSupabasePublicCatalog();
    } else if (lastLoadedStaffModeRef.current === null) {
      lastLoadedStaffModeRef.current = isStaff;
    }
  }, [authReady, isStaff, loadSupabasePublicCatalog]);

  // Load signed-in customer's orders, payments, refunds, notifications, and private special packages from Supabase
  const loadCustomerSupabaseData = useCallback(async () => {
    const reqId = ++customerRequestSeqRef.current;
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

      if (!mountedRef.current || reqId !== customerRequestSeqRef.current) return;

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
        const nowIso = new Date().toISOString();
        setCustomerNotifications(
          notifRes.data.map((r) => {
            const item = mapSupabaseNotificationRow(r as Record<string, unknown>);
            if (item.isRead) {
              pendingReadNotifIdsRef.current.delete(item.id);
              return item;
            }
            if (pendingReadNotifIdsRef.current.has(item.id)) {
              return { ...item, isRead: true, readAt: item.readAt || nowIso };
            }
            return item;
          })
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
        if (!mountedRef.current || reqId !== customerRequestSeqRef.current) return;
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

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('offnot_store_sync_v1');
      }
    } catch {
      channel = null;
    }

    const onRefresh = () => {
      void loadCustomerSupabaseData();
      void loadSupabasePublicCatalog();
      void loadGatewayConfig();
    };

    const onSettingsPatched = (ev: Event) => {
      const customEv = ev as CustomEvent<Partial<StoreSetting> | undefined>;
      const patch = customEv.detail;
      if (patch && typeof patch === 'object') {
        setStoreSettings((prev: StoreSetting) =>
          normalizeStoreSettings({
            ...(prev || DEFAULT_STORE_SETTINGS),
            ...patch,
          })
        );
      }
      try {
        channel?.postMessage({ type: 'store-sync', ts: Date.now() });
      } catch {
        // ignore BroadcastChannel failures
      }
      try {
        window.localStorage.setItem('offnot_store_sync_ping_v1', String(Date.now()));
      } catch {
        // ignore storage restrictions
      }
    };

    const onBroadcast = () => {
      void loadSupabasePublicCatalog();
      void loadCustomerSupabaseData();
    };

    const onStorageSync = (ev: StorageEvent) => {
      if (ev.key === 'offnot_store_sync_ping_v1') {
        onBroadcast();
      }
    };

    if (channel) {
      channel.onmessage = onBroadcast;
    }
    window.addEventListener('offnot-refresh-store', onRefresh);
    window.addEventListener('offnot-settings-patched', onSettingsPatched);
    window.addEventListener('storage', onStorageSync);
    return () => {
      window.removeEventListener('offnot-refresh-store', onRefresh);
      window.removeEventListener('offnot-settings-patched', onSettingsPatched);
      window.removeEventListener('storage', onStorageSync);
      channel?.close();
    };
  }, [loadCustomerSupabaseData, loadSupabasePublicCatalog, loadGatewayConfig]);

  const retryCatalogLoad = useCallback(async () => {
    if (retryingCatalog) return;
    setRetryingCatalog(true);
    try {
      await ensureSupabaseConfigured();
      await Promise.all([
        loadSupabasePublicCatalog(),
        loadCustomerSupabaseData(),
        loadGatewayConfig(),
      ]);
    } finally {
      setRetryingCatalog(false);
    }
  }, [retryingCatalog, loadSupabasePublicCatalog, loadCustomerSupabaseData, loadGatewayConfig]);

  // Ensure reconnecting to the internet recovers even if initial /api/public-config failed while offline
  useEffect(() => {
    const handleOnlineRecovery = () => {
      void retryCatalogLoad();
    };
    window.addEventListener('online', handleOnlineRecovery);
    return () => {
      window.removeEventListener('online', handleOnlineRecovery);
    };
  }, [retryCatalogLoad]);

  // Realtime listener for ALL public storefront changes (products, inventory, packages, banners, settings, flash sales, categories, reviews)
  // Plus focus/visibility/online revalidation and 45s visible-tab polling fallback so every visitor stays in sync.
  useEffect(() => {
    if (!supabase || !supabaseSchemaReady) return;

    let debounceTimer: number | null = null;
    const schedulePublicSync = (includeUserSpecials = false) => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void loadSupabasePublicCatalog();
        if (includeUserSpecials) {
          void loadCustomerSupabaseData();
        }
      }, 250);
    };

    let wasRealtimeUnhealthy = false;

    const forceRevalidate = () => {
      if (document.visibilityState === 'hidden') return;
      void loadSupabasePublicCatalog();
      if (user) {
        void loadCustomerSupabaseData();
      }
    };

    const publicChannel = supabase
      .channel('offnot_public_catalog_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'products' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'inventory' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'solar_packages' },
        () => schedulePublicSync(true)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'banners' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'featured_sections' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'flash_sales' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'store_settings' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reviews' },
        () => schedulePublicSync(false)
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'product_categories' },
        () => schedulePublicSync(false)
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          const recovered = wasRealtimeUnhealthy;
          wasRealtimeUnhealthy = false;
          realtimeHealthyRef.current = true;
          if (recovered) {
            forceRevalidate();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          realtimeHealthyRef.current = false;
          wasRealtimeUnhealthy = true;
        }
      });

    const revalidateIfStale = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - lastCatalogFetchAtRef.current < 2500) return;
      void loadSupabasePublicCatalog();
      if (user) {
        void loadCustomerSupabaseData();
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        revalidateIfStale();
      }
    };

    window.addEventListener('focus', revalidateIfStale);
    window.addEventListener('online', forceRevalidate);
    document.addEventListener('visibilitychange', handleVisibility);

    // Controlled polling fallback: 15s when Realtime disconnects/fails, 45s when healthy
    const pollTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const minInterval = realtimeHealthyRef.current ? 45000 : 15000;
      if (Date.now() - lastCatalogFetchAtRef.current >= minInterval - 500) {
        void loadSupabasePublicCatalog();
      }
    }, 15000);

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      window.removeEventListener('focus', revalidateIfStale);
      window.removeEventListener('online', forceRevalidate);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(pollTimer);
      void supabase?.removeChannel(publicChannel);
    };
  }, [supabaseSchemaReady, user, loadSupabasePublicCatalog, loadCustomerSupabaseData]);

  // Realtime listener for signed-in customer's private orders, payments, notifications, and refunds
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

  const hasOldDemoProduct = sbProducts.some((p) => p.isDemo);
  const hasOldDemoPkg = sbPackages.some(
    (p) => p.isDemo || p.id === 'demo-offnot-4kva-package'
  );
  const hasOldWikiImage = sbProducts.some(
    (p) => typeof p.imageUrl === 'string' && p.imageUrl.includes('wikimedia.org')
  );

  const isFallbackUnconfigured = !supabase && !isSupabaseHydrationPending() && !supabaseSchemaReady;

  const cleanLiveProducts = sbProducts.filter(
    (p) => !p.isDemo && !(typeof p.imageUrl === 'string' && p.imageUrl.includes('wikimedia.org'))
  );
  const cleanLivePackages = sbPackages.filter(
    (p) =>
      !p.isDemo &&
      p.id !== 'demo-offnot-4kva-package' &&
      !(p.isSpecialCustomerPackage || Boolean(p.assignedUserId))
  );

  // Never serve hardcoded seedData prices when Supabase failed or is configured without confirmed catalog
  const productFallbackBlocked = Boolean(productsError || catalogError || supabase);
  const packageFallbackBlocked = Boolean(packagesError || catalogError || supabase);

  const isUsingFallbackCatalog =
    hasLoadedProducts &&
    hasLoadedPackages &&
    ((isFallbackUnconfigured && !catalogError) ||
      (!productFallbackBlocked &&
        !packageFallbackBlocked &&
        ((cleanLiveProducts.length === 0 && cleanLivePackages.length === 0) ||
          hasOldDemoProduct ||
          hasOldDemoPkg ||
          hasOldWikiImage)));

  const usingDemoCatalog = isUsingFallbackCatalog;

  const loadingCatalog = !hasLoadedProducts || !hasLoadedPackages;
  const initialStoreReady =
    launchStateReady &&
    hasLoadedPublicSettings &&
    hasLoadedBanners &&
    hasLoadedCategories &&
    hasLoadedProducts &&
    hasLoadedPackages;

  const products = !hasLoadedProducts
    ? []
    : cleanLiveProducts.length > 0
      ? cleanLiveProducts
      : productFallbackBlocked || hasConfirmedProducts
        ? []
        : OFFNOT_PRODUCTS;

  const packages = !hasLoadedPackages
    ? []
    : cleanLivePackages.length > 0
      ? [...cleanLivePackages].sort((a, b) => a.priceNgn - b.priceNgn)
      : packageFallbackBlocked || hasConfirmedPackages
        ? []
        : [...OFFNOT_PACKAGES].sort((a, b) => a.priceNgn - b.priceNgn);

  const categories =
    (!hasLoadedCategories && !hasLoadedProducts) ||
    (Boolean(supabase) &&
      productsError &&
      categoriesError &&
      sbCategories.length === 0 &&
      products.length === 0)
      ? []
      : Array.from(
          new Set([
            ...PRODUCT_CATEGORIES,
            ...sbCategories,
            ...products.map((p) => p.category).filter(Boolean),
          ])
        );

  const specialPackages = user
    ? userSpecialPackages.filter(
        (sp) =>
          !sp.assignedUserId ||
          sp.assignedUserId === user.uid ||
          (profileId && sp.assignedUserId === profileId)
      )
    : [];

  const staffSpecialPackages = sbPackages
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
      const idToken = await user?.getAccessToken().catch(() => null);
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
      } catch {
        // swallow non-fatal notification log noise
      }
    }
  }

  const unreadNotificationCount = useMemo(
    () => (user ? customerNotifications.filter((n) => n.isRead !== true).length : 0),
    [user, customerNotifications]
  );

  useEffect(() => {
    if (!user) {
      pendingReadNotifIdsRef.current.clear();
    }
  }, [user]);

  const markNotificationsRead = useCallback(
    async (targetIds?: string[]) => {
      if (!user) return;
      const idsToMark = customerNotifications
        .filter((n) => n.isRead !== true && (!targetIds || targetIds.includes(n.id)))
        .map((n) => n.id);
      if (idsToMark.length === 0) return;

      const nowIso = new Date().toISOString();
      for (const id of idsToMark) {
        pendingReadNotifIdsRef.current.add(id);
      }
      setCustomerNotifications((prev) =>
        prev.map((n) =>
          idsToMark.includes(n.id) ? { ...n, isRead: true, readAt: n.readAt || nowIso } : n
        )
      );

      let persisted = false;
      if (supabase && profileId) {
        try {
          const { error: updErr } = await supabase
            .from('notifications')
            .update({ is_read: true, read_at: nowIso })
            .in('id', idsToMark)
            .eq('user_id', profileId);
          if (!updErr) {
            persisted = true;
          }
        } catch {
          // fallback to authenticated backend endpoint below
        }
      }

      if (!persisted) {
        try {
          let token = await user.getAccessToken();
          if (token) {
            let res = await fetch('/api/notifications/mark-read', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ ids: idsToMark }),
            });
            if (res.status === 401) {
              const refreshed = await user.getAccessToken(true);
              if (refreshed) {
                token = refreshed;
                res = await fetch('/api/notifications/mark-read', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({ ids: idsToMark }),
                });
              }
            }
            if (res.ok) {
              persisted = true;
            }
          }
        } catch {
          // handled cleanly below
        }
      }

      if (!persisted) {
        for (const id of idsToMark) {
          pendingReadNotifIdsRef.current.delete(id);
        }
        setCustomerNotifications((prev) =>
          prev.map((n) =>
            idsToMark.includes(n.id) ? { ...n, isRead: false, readAt: undefined } : n
          )
        );
        throw new Error('Unable to save notification read status right now.');
      }

      void loadCustomerSupabaseData();
    },
    [user, profileId, customerNotifications, loadCustomerSupabaseData]
  );

  async function claimFlashSaleSlot(
    saleId: string,
    claimerUid: string
  ): Promise<{ claimed: boolean; reason?: string }> {
    if (!saleId || !claimerUid) {
      return { claimed: false, reason: 'Missing flash sale or user ID.' };
    }
    if (!supabase || !supabaseSchemaReady) {
      return { claimed: true };
    }
    try {
      const { data: row, error } = await supabase
        .from('flash_sales')
        .select('id,claimed_user_ids,claimed_count,max_buyers,is_active,status')
        .eq('id', saleId)
        .maybeSingle();

      if (error || !row) {
        return { claimed: true };
      }
      const currentIds = Array.isArray(row.claimed_user_ids)
        ? row.claimed_user_ids.map((v: unknown) => String(v))
        : [];
      if (currentIds.includes(claimerUid)) {
        return { claimed: true };
      }
      if (!row.is_active || row.status === 'PAUSED') {
        return { claimed: false, reason: 'Flash sale has ended.' };
      }
      const currentCount = Math.max(0, Number(row.claimed_count) || 0);
      const maxBuyers = Math.max(1, Number(row.max_buyers) || 1);
      if (currentCount >= maxBuyers || row.status === 'SOLD_OUT') {
        return { claimed: false, reason: 'All flash sale slots have already been claimed.' };
      }
      const nextCount = currentCount + 1;
      const soldOut = nextCount >= maxBuyers;
      await supabase
        .from('flash_sales')
        .update({
          claimed_count: nextCount,
          claimed_user_ids: [...currentIds, claimerUid].slice(0, 500),
          status: soldOut ? 'SOLD_OUT' : 'ACTIVE',
          is_active: !soldOut,
        })
        .eq('id', saleId);
      return { claimed: true };
    } catch {
      return { claimed: true };
    }
  }

  const activeFromDatabase = sbBanners.filter(
    (b) => b.isActive && (Boolean(b.imageUrl?.trim()) || Boolean(b.title?.trim()))
  );
  const activeBanners = !hasLoadedBanners || bannersError ? [] : activeFromDatabase;
  const flashSales = sbFlashSales;
  const nowIso = new Date().toISOString();
  const activeFlashSales = sbFlashSales.filter((sale) => {
    if (!sale.isActive || sale.status !== 'ACTIVE') return false;
    if ((sale.claimedCount || 0) >= (sale.maxBuyers || 1)) return false;
    if (sale.endsAt && sale.endsAt < nowIso) return false;
    return true;
  });

  const rawLogoUrl = storeSettings.logoUrl?.trim();
  const logoUrl =
    !rawLogoUrl || rawLogoUrl.startsWith('/assets/aistudio/')
      ? DEFAULT_LOGO_URL
      : sanitizeAssetImageUrl(rawLogoUrl, DEFAULT_LOGO_URL);
  const rawFaviconUrl = storeSettings.faviconUrl?.trim();
  const faviconUrl =
    !rawFaviconUrl || rawFaviconUrl.startsWith('/assets/aistudio/')
      ? DEFAULT_FAVICON_URL
      : sanitizeAssetImageUrl(rawFaviconUrl, DEFAULT_FAVICON_URL);
  const rawAppIconUrl = storeSettings.appIconUrl?.trim();
  const appIconUrl =
    !rawAppIconUrl ||
    rawAppIconUrl === '/pwa-512x512.png' ||
    rawAppIconUrl.startsWith('/assets/aistudio/')
      ? DEFAULT_APP_ICON_URL
      : sanitizeAssetImageUrl(rawAppIconUrl, DEFAULT_APP_ICON_URL);
  const featuredSectionImages: Record<string, string> = {
    ...DEFAULT_FEATURED_SECTION_IMAGES,
  };
  for (const item of sbFeaturedDocs) {
    if (item?.key && item?.imageUrl?.trim()) {
      featuredSectionImages[item.key] = sanitizeCatalogImageUrl(
        item.imageUrl,
        featuredSectionImages[item.key] || ''
      );
    }
  }

  return (
    <StoreContext.Provider
      value={{
        products,
        packages,
        categories,
        specialPackages,
        staffSpecialPackages,
        storeSettings,
        logoUrl,
        faviconUrl,
        appIconUrl,
        banners: sbBanners,
        activeBanners,
        flashSales,
        activeFlashSales,
        featuredSectionImages,
        reviews: sbReviews,
        customerOrders,
        customerPayments,
        customerRefunds,
        customerNotifications,
        unreadNotificationCount,
        markNotificationsRead,
        pricingAuditLogs,
        gatewayConfig,
        loadingCatalog,
        loadingProducts: !hasLoadedProducts,
        loadingPackages: !hasLoadedPackages,
        loadingCategories: !hasLoadedCategories,
        loadingReviews: !hasLoadedReviews,
        loadingSettings: !hasLoadedPublicSettings,
        loadingLaunchState: !launchStateReady,
        initialStoreReady,
        settingsLoadedFromServer,
        loadingBanners: !hasLoadedBanners,
        usingDemoCatalog,
        isUsingFallbackCatalog,
        catalogError,
        productsError,
        packagesError,
        categoriesError,
        bannersError,
        settingsError,
        retryingCatalog,
        lastCatalogSyncAt,
        retryCatalogLoad,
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
