import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BellRing,
  Calendar,
  CalendarRange,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Copy,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Package,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Send,
  Settings,
  Share2,
  Shield,
  ShieldAlert,
  Star,
  Trash2,
  TrendingUp,
  Truck,
  Unlock,
  Upload,
  UserPlus,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { ReceiptModal } from '../components/ReceiptModal';
import { AdHocStaffDashboard } from '../components/AdHocStaffDashboard';
import { TechnicianDashboard } from '../components/TechnicianDashboard';
import { StaffCustomerRegistrationPanel } from '../components/StaffCustomerRegistrationPanel';
import { RegistrationAnalyticsPanel } from '../components/RegistrationAnalyticsPanel';
import { MyReferralCodeCard } from '../components/MyReferralCodeCard';
import { ProductApprovalsPanel } from '../components/ProductApprovalsPanel';
import { StaffReferralPerformancePanel } from '../components/StaffReferralPerformancePanel';
import { DatabaseMigrationsPanel } from '../components/DatabaseMigrationsPanel';
import { DeliveryZonesEditorCard } from '../components/DeliveryZonesEditorCard';
import { normalizeDeliveryZones } from '../shared/deliveryZones';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { supabase } from '../lib/supabase';
import {
  OFFNOT_SCHEMA_PART_1_TABLES_SQL,
  OFFNOT_SCHEMA_PART_2_RLS_SQL,
  OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL,
  OFFNOT_SCHEMA_PART_4_PHASE6_SCHEMA_SQL,
  OFFNOT_SCHEMA_PART_5_PHASE6_RLS_SQL,
} from '../utils/supabaseSchemaSql';
import {
  ALL_MONTHLY_CONFIG_DURATIONS,
  ALL_WEEKLY_CONFIG_DURATIONS,
  applyDefaultPricingRates,
  APPROVED_MONTHLY_DURATIONS,
  APPROVED_WEEKLY_DURATIONS,
  computeAuthoritativeInstalmentPricing,
  formatPricingDiffSummary,
  getActiveMonthlyDurations,
  getActiveWeeklyDurations,
  MAX_MONTHLY_DURATION,
  MAX_WEEKLY_DURATION,
  normalizePricingConfig,
  STRICT_RELEASE_POLICY_COPY,
  type InstalmentFrequency,
} from '../shared/instalmentPricing';
import {
  inferOffnotStaffRoleAndBranch,
  isCustomerAccountRecord,
  isManagementStaffRole,
  isOfficialStaffEmail,
} from '../shared/staffIdentity';
import {
  PRODUCT_CATEGORIES,
  STAFF_ROLE_LABELS,
  type AuditLog,
  type BannerSlide,
  type FlashSale,
  type Inquiry,
  type InstalmentPricingConfig,
  type InstalmentScheduleItem,
  type NotificationLog,
  type Order,
  type PageRoute,
  type PaymentRecord,
  type PricingRateAuditLog,
  type Product,
  type ProductCategory,
  type ProductChangeRequest,
  type RefundRequest,
  type Review,
  type RolePermission,
  type SocialLinkConfig,
  type SolarPackage,
  type StaffMember,
  type StaffRole,
  type StoreBranch,
  type StoreSetting,
  type StoreStatus,
  type UserProfile,
} from '../types';
import {
  downloadCsv,
  formatCustomerWhatsAppLink,
  formatNgn,
  formatOrderPlanLabel,
  formatOrderStatusLabel,
} from '../utils/instalments';
import {
  DEFAULT_REFUND_POLICY_SUMMARY,
  DEFAULT_REFUND_REASONS,
  maskVerifierIdentity,
  OFFICIAL_PRODUCTION_URL,
} from '../utils/branches';
import {
  DEFAULT_APP_ICON_URL,
  DEFAULT_BANNER_SLIDES,
  DEFAULT_BRANCHES,
  DEFAULT_FAVICON_URL,
  DEFAULT_FEATURED_SECTION_IMAGES,
  DEFAULT_FEATURED_SECTIONS,
  DEFAULT_HERO_SHOWCASE,
  DEFAULT_LOGO_URL,
  DEFAULT_ROLE_PERMISSIONS,
  DEFAULT_SOCIAL_LINKS,
  DEFAULT_STORE_SETTINGS,
  OFFNOT_PACKAGES,
  OFFNOT_PRODUCTS,
} from '../utils/seedData';
import {
  normalizeGalleryImageList,
  sanitizeAssetImageUrl,
  sanitizeCatalogImageUrl,
  sanitizeHttpUrl,
} from '../utils/sanitize';
import { uploadImageToOffnotStorage } from '../utils/imageOptimizer';

interface AdminDashboardPageProps {
  onNavigate: (route: PageRoute) => void;
}

type AdminTab =
  | 'overview'
  | 'orders'
  | 'payments'
  | 'packages'
  | 'products'
  | 'product-approvals'
  | 'customers'
  | 'registrations'
  | 'campaigns'
  | 'flash-sales'
  | 'launch'
  | 'inquiries'
  | 'staff'
  | 'settings'
  | 'migrations';

const ADMIN_TAB_STORAGE_KEY = 'offnot_admin_tab_v1';
const VALID_ADMIN_TABS: AdminTab[] = [
  'overview',
  'orders',
  'payments',
  'packages',
  'products',
  'product-approvals',
  'customers',
  'registrations',
  'campaigns',
  'flash-sales',
  'launch',
  'inquiries',
  'staff',
  'settings',
  'migrations',
];

function getInitialAdminTab(): AdminTab {
  try {
    const saved = sessionStorage.getItem(ADMIN_TAB_STORAGE_KEY);
    if (saved && VALID_ADMIN_TABS.includes(saved as AdminTab)) {
      return saved as AdminTab;
    }
  } catch {
    // ignore storage errors
  }
  return 'overview';
}

function toMs(ts: unknown): number {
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
  if (typeof ts === 'string' || typeof ts === 'number') {
    const parsed = new Date(ts).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

const sanitizeAssetUrl = sanitizeAssetImageUrl;

export function AdminDashboardPage({ onNavigate }: AdminDashboardPageProps) {
  const {
    user,
    profileId,
    authReady,
    staffLoading,
    supabaseSchemaReady,
    refreshSupabaseSchemaStatus,
    isStaff,
    isSuperAdmin,
    isManagementStaff,
    canRegisterCustomers,
    staffRole,
    staffRecord,
    permissions,
    createStaffAccount,
    deleteUserRecord,
    resetPassword,
    linkOrUpdatePassword,
    logout,
  } = useAuth();
  const {
    products,
    packages,
    categories: storeCategories,
    staffSpecialPackages,
    storeSettings,
    logoUrl,
    faviconUrl,
    appIconUrl,
    banners,
    flashSales,
    featuredSectionImages,
    reviews,
    pricingAuditLogs,
    loadingSettings,
    settingsLoadedFromServer,
    usingDemoCatalog,
    gatewayConfig,
    claimFlashSaleSlot,
    logAndSendNotification,
  } = useStore();

  const isBranchSalesRep = staffRole === 'sales_rep' || staffRole === 'sales_staff';
  const assignedBranch = staffRecord?.branch || '';

  const [tab, setTab] = useState<AdminTab>(() => getInitialAdminTab());
  useEffect(() => {
    try {
      sessionStorage.setItem(ADMIN_TAB_STORAGE_KEY, tab);
    } catch {
      // ignore storage errors
    }
  }, [tab]);
  const [analyticsPeriod, setAnalyticsPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>(
    'monthly'
  );
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [refundRequests, setRefundRequests] = useState<RefundRequest[]>([]);
  const [usersList, setUsersList] = useState<UserProfile[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const customerUsersList = useMemo(
    () => usersList.filter((u) => isCustomerAccountRecord(u, staffList)),
    [usersList, staffList]
  );
  const [reconcilingStaff, setReconcilingStaff] = useState(false);
  const autoReconciledRef = useRef(false);
  const [rolePermsMap, setRolePermsMap] = useState<Record<StaffRole, RolePermission>>(
    DEFAULT_ROLE_PERMISSIONS
  );
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [notificationsList, setNotificationsList] = useState<NotificationLog[]>([]);
  const [bannerMsg, setBannerMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [emailEnableNeeded, setEmailEnableNeeded] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Sync default branch scope for Dugbe / Dalute Sales Reps
  useEffect(() => {
    if (isBranchSalesRep && assignedBranch && assignedBranch !== 'Head Office') {
      setBranchFilter(assignedBranch);
    } else {
      setBranchFilter('ALL');
    }
  }, [isBranchSalesRep, assignedBranch]);

  // Modals & Forms
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [productModalError, setProductModalError] = useState('');
  const [productProposalReason, setProductProposalReason] = useState('');
  const [productChangeRequests, setProductChangeRequests] = useState<ProductChangeRequest[]>([]);
  const [pendingProductApprovalsCount, setPendingProductApprovalsCount] = useState(0);
  const [loadingProductChangeRequests, setLoadingProductChangeRequests] = useState(false);
  const [uploadingProductPhotos, setUploadingProductPhotos] = useState(false);
  const [productUploadProgress, setProductUploadProgress] = useState('');
  const [productPhotoUrlDraft, setProductPhotoUrlDraft] = useState('');
  const [editingPackage, setEditingPackage] = useState<SolarPackage | null>(null);
  const [showPackageModal, setShowPackageModal] = useState(false);
  const [packageModalError, setPackageModalError] = useState('');
  const [uploadingPackagePhotos, setUploadingPackagePhotos] = useState(false);
  const [packageUploadProgress, setPackageUploadProgress] = useState('');
  const [packagePhotoUrlDraft, setPackagePhotoUrlDraft] = useState('');
  const [notifySpecialUser, setNotifySpecialUser] = useState(true);

  const [scheduleOrder, setScheduleOrder] = useState<Order | null>(null);
  const [deliveryDate, setDeliveryDate] = useState('');
  const [installationDate, setInstallationDate] = useState('');
  const [scheduleTechnicianId, setScheduleTechnicianId] = useState('');
  const [showStandaloneServiceModal, setShowStandaloneServiceModal] = useState(false);
  const [serviceJobForm, setServiceJobForm] = useState({
    customerName: '',
    customerPhone: '',
    siteAddress: '',
    branch: 'Dugbe Branch',
    serviceType: 'MAINTENANCE' as 'INSTALLATION' | 'MAINTENANCE' | 'INSPECTION' | 'REPAIR',
    scheduledDate: new Date().toISOString().split('T')[0],
    technicianProfileId: '',
    notes: '',
  });
  const [savingServiceJob, setSavingServiceJob] = useState(false);

  const [overrideOrder, setOverrideOrder] = useState<Order | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  const [approvalOrder, setApprovalOrder] = useState<Order | null>(null);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [decidingApproval, setDecidingApproval] = useState(false);

  const [savingProduct, setSavingProduct] = useState(false);
  const [savingPackage, setSavingPackage] = useState(false);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [togglingTierUid, setTogglingTierUid] = useState<string | null>(null);
  const [savingManualPay, setSavingManualPay] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [receiptPayment, setReceiptPayment] = useState<PaymentRecord | null>(null);

  const [manualPayOrder, setManualPayOrder] = useState<Order | null>(null);
  const [manualPayAmount, setManualPayAmount] = useState<number>(0);
  const [manualPayRef, setManualPayRef] = useState('');
  const [manualPayMethod, setManualPayMethod] = useState<'bank_transfer' | 'branch_cash'>(
    'bank_transfer'
  );

  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('ALL');

  // Create Staff Login (Email + Password) State
  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffEmail, setNewStaffEmail] = useState('');
  const [newStaffPassword, setNewStaffPassword] = useState('');
  const [showNewStaffPwd, setShowNewStaffPwd] = useState(false);
  const [newStaffPhone, setNewStaffPhone] = useState('');
  const [newStaffRole, setNewStaffRole] = useState<StaffRole>('sales_rep');
  const [newStaffBranch, setNewStaffBranch] = useState('Dugbe Branch');
  const [newStaffCanRegisterCustomers, setNewStaffCanRegisterCustomers] = useState(false);
  const [creatingStaff, setCreatingStaff] = useState(false);
  const [regAnalyticsRefresh, setRegAnalyticsRefresh] = useState(0);

  // Assign Existing User State
  const [staffUidInput, setStaffUidInput] = useState('');
  const [staffRoleInput, setStaffRoleInput] = useState<StaffRole>('sales_rep');
  const [staffBranchInput, setStaffBranchInput] = useState('Dugbe Branch');

  // Super Admin Email+Password Credential Link
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [showAdminPwd, setShowAdminPwd] = useState(false);
  const [linkingPwd, setLinkingPwd] = useState(false);

  // Customer management (Reset Password & Super Admin Delete Account Modal)
  const [resettingEmail, setResettingEmail] = useState<string | null>(null);
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserProfile | null>(null);
  const [deleteUserReason, setDeleteUserReason] = useState('');
  const [deleteUserTypedConfirm, setDeleteUserTypedConfirm] = useState('');
  const [deleteUserModalError, setDeleteUserModalError] = useState('');
  const [deletingUserUid, setDeletingUserUid] = useState<string | null>(null);

  // Order Deletion (Super Admin Only Modal) & Refund Resolution (Accounts+)
  const [deleteOrderTarget, setDeleteOrderTarget] = useState<Order | null>(null);
  const [deleteOrderReason, setDeleteOrderReason] = useState('');
  const [deleteOrderTypedConfirm, setDeleteOrderTypedConfirm] = useState('');
  const [deleteOrderModalError, setDeleteOrderModalError] = useState('');
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null);
  const [resolvingRefund, setResolvingRefund] = useState<RefundRequest | null>(null);
  const [refundDecisionRef, setRefundDecisionRef] = useState('');
  const [refundDecisionNotes, setRefundDecisionNotes] = useState('');
  const [savingRefundDecision, setSavingRefundDecision] = useState(false);

  // Catalog Delete / Archive / Zero-Stock Active Order Safety Modal
  const [catalogSafetyModal, setCatalogSafetyModal] = useState<{
    kind: 'delete' | 'unpublish' | 'zero_stock';
    targetType: 'product' | 'package';
    targetId: string;
    targetName: string;
    totalOrders: number;
    activeOrders: number;
    activeInstalmentOrders: number;
    sampleOrderNumbers: string[];
    onConfirmProceed?: () => void;
  } | null>(null);
  const [catalogSafetyBusy, setCatalogSafetyBusy] = useState(false);
  const catalogSafetyConfirmedRef = useRef(false);
  const productEditorFormRef = useRef<HTMLFormElement | null>(null);
  const packageEditorFormRef = useRef<HTMLFormElement | null>(null);

  // Super-Admin-Only Branding (Logo, App Icon, Favicon), Hero Showcase & 8:1 Responsive Slideshow Banners
  const [brandingLogoUrl, setBrandingLogoUrl] = useState(logoUrl || DEFAULT_LOGO_URL);
  const [brandingFaviconUrl, setBrandingFaviconUrl] = useState(faviconUrl || DEFAULT_FAVICON_URL);
  const [brandingAppIconUrl, setBrandingAppIconUrl] = useState(appIconUrl || DEFAULT_APP_ICON_URL);
  const [savingBranding, setSavingBranding] = useState(false);
  const [heroForm, setHeroFormState] = useState({ ...DEFAULT_HERO_SHOWCASE });
  const dirtyHeroEditsRef = useRef<boolean>(false);
  const setHeroForm = React.useCallback(
    (updater: React.SetStateAction<typeof DEFAULT_HERO_SHOWCASE>) => {
      dirtyHeroEditsRef.current = true;
      setHeroFormState(updater);
    },
    []
  );
  const [savingHero, setSavingHero] = useState(false);
  const [featuredForm, setFeaturedForm] = useState<Record<string, string>>(() => ({
    ...DEFAULT_FEATURED_SECTION_IMAGES,
  }));
  const [savingFeaturedKey, setSavingFeaturedKey] = useState<string | null>(null);
  const [savingAllFeatured, setSavingAllFeatured] = useState(false);
  const [editingBanner, setEditingBanner] = useState<BannerSlide | null>(null);
  const [showBannerModal, setShowBannerModal] = useState(false);
  const [savingBanner, setSavingBanner] = useState(false);
  const [seedingBanners, setSeedingBanners] = useState(false);
  const [editingFlashSale, setEditingFlashSale] = useState<FlashSale | null>(null);
  const [showFlashSaleModal, setShowFlashSaleModal] = useState(false);
  const [savingFlashSale, setSavingFlashSale] = useState(false);
  const [flashSaleError, setFlashSaleError] = useState('');
  const [testingWhatsApp, setTestingWhatsApp] = useState(false);
  const [testWhatsAppPhone, setTestWhatsAppPhone] = useState('');

  // Happy New Month & New Product Broadcast Campaigns
  const [broadcastSubject, setBroadcastSubject] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [selectedCatalogRef, setSelectedCatalogRef] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);
  const [sendingNewMonth, setSendingNewMonth] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [campaignFeedback, setCampaignFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [notifyUsersOnProductSave, setNotifyUsersOnProductSave] = useState(false);
  const [notifyUsersOnPackageSave, setNotifyUsersOnPackageSave] = useState(false);
  const autoMonthlySentRef = useRef<string>('');
  const autoHappyNewMonthFnRef = useRef<((isAuto?: boolean) => Promise<void>) | null>(null);
  const autoReminderSentRef = useRef<string>('');
  const autoDueReminderFnRef = useRef<((isAuto?: boolean) => Promise<void>) | null>(null);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [generatedSchemaSql, setGeneratedSchemaSql] = useState('');
  const [activeSqlBatchLabel, setActiveSqlBatchLabel] = useState('');
  const [copiedSqlBatches, setCopiedSqlBatches] = useState<string[]>([]);
  const sqlEditorBatches = useMemo(
    () => [
      {
        label: 'Part 1: Tables & Triggers',
        description: 'Creates all base OFFNOT tables, 9-role constraints, triggers & storage buckets.',
        sql: OFFNOT_SCHEMA_PART_1_TABLES_SQL,
        bytes: OFFNOT_SCHEMA_PART_1_TABLES_SQL.length,
      },
      {
        label: 'Part 2: Security (RLS)',
        description: 'Enables Row Level Security and staff/customer access policies.',
        sql: OFFNOT_SCHEMA_PART_2_RLS_SQL,
        bytes: OFFNOT_SCHEMA_PART_2_RLS_SQL.length,
      },
      {
        label: 'Part 3: RPCs & Categories',
        description: 'Installs Paystack verification RPCs, auth sync, 9-role permissions & categories.',
        sql: OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL,
        bytes: OFFNOT_SCHEMA_PART_3_RPCS_SEED_SQL.length,
      },
      {
        label: 'Part 4: Phase 6 Staff Roles & Attribution',
        description: 'Upgrades 9 staff roles, phone normalization, attribution ledger & OTP activation.',
        sql: OFFNOT_SCHEMA_PART_4_PHASE6_SCHEMA_SQL,
        bytes: OFFNOT_SCHEMA_PART_4_PHASE6_SCHEMA_SQL.length,
      },
      {
        label: 'Part 5: Phase 6 Technician Jobs & Hardened RLS',
        description: 'Adds technician job workflow guards, customer preservation & hardened RLS.',
        sql: OFFNOT_SCHEMA_PART_5_PHASE6_RLS_SQL,
        bytes: OFFNOT_SCHEMA_PART_5_PHASE6_RLS_SQL.length,
      },
    ],
    []
  );

  // Store Settings & Duration-Based Service Charge Config state
  const [settingsForm, setSettingsFormState] = useState<StoreSetting>(storeSettings);
  const dirtySettingsEditsRef = useRef<boolean>(false);
  const setSettingsForm = React.useCallback(
    (updater: React.SetStateAction<StoreSetting>) => {
      dirtySettingsEditsRef.current = true;
      setSettingsFormState(updater);
    },
    []
  );
  const [pricingConfigForm, setPricingConfigForm] = useState<InstalmentPricingConfig>(() =>
    normalizePricingConfig(storeSettings.instalmentPricingConfig)
  );
  const [savingPricingConfig, setSavingPricingConfig] = useState(false);
  const [confirmPricingModalOpen, setConfirmPricingModalOpen] = useState(false);
  const [pricingPreviewPriceNgn, setPricingPreviewPriceNgn] = useState<number>(500000);
  const [pricingPreviewFreq, setPricingPreviewFreq] = useState<InstalmentFrequency>('monthly');
  const [pricingPreviewDuration, setPricingPreviewDuration] = useState<number>(3);
  const [pricingSyncStatus, setPricingSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [pricingSyncError, setPricingSyncError] = useState<string>('');
  const pricingAutoSaveTimerRef = useRef<number | null>(null);
  const latestPricingSyncSeqRef = useRef<number>(0);
  const pendingPricingToggleRef = useRef<boolean>(false);
  const dirtyPricingEditsRef = useRef<boolean>(false);
  const pricingSaveInFlightRef = useRef<boolean>(false);
  const queuedPricingSaveRef = useRef<{
    config: InstalmentPricingConfig;
    options?: { closeConfirmModal?: boolean; showToast?: boolean };
  } | null>(null);

  // Official Store Launch Control & Waitlist State
  const [launchOverview, setLaunchOverview] = useState<{
    launchState: {
      storeStatus: StoreStatus;
      scheduledLaunchDate: string;
      scheduledLaunchTime: string;
      scheduledLaunchEnabled: boolean;
      launchAnnouncement: string;
      publishedAt: string | null;
    };
    readiness: {
      emailConfigured: boolean;
      smsConfigured: boolean;
      canonicalUrl: string;
    };
    waitlistUsers: Array<Record<string, unknown>>;
    pendingWaitlistCount: number;
    notificationJobs: Array<Record<string, unknown>>;
    auditLogs: Array<Record<string, unknown>>;
  } | null>(null);
  const [loadingLaunchOverview, setLoadingLaunchOverview] = useState(false);
  const [launchOverviewError, setLaunchOverviewError] = useState('');
  const [togglingBankTransfer, setTogglingBankTransfer] = useState(false);
  const [savingLaunchSettings, setSavingLaunchSettings] = useState(false);
  const [publishingStore, setPublishingStore] = useState(false);
  const [pausingStore, setPausingStore] = useState(false);
  const [retryingLaunchJobs, setRetryingLaunchJobs] = useState(false);
  const [confirmPublishModalOpen, setConfirmPublishModalOpen] = useState(false);
  const [launchDateInput, setLaunchDateInput] = useState(
    storeSettings.scheduledLaunchDate || '2026-12-20'
  );
  const [launchTimeInput, setLaunchTimeInput] = useState(
    storeSettings.scheduledLaunchTime || '09:00'
  );
  const [launchScheduleEnabled, setLaunchScheduleEnabled] = useState(
    Boolean(storeSettings.scheduledLaunchEnabled)
  );
  const [launchAnnouncementInput, setLaunchAnnouncementInput] = useState(
    storeSettings.launchAnnouncement ||
      'Welcome to the official OFFNOT ENERGY online solar store! Shop inverters, batteries, solar panels & flexible 1–12 month and 1–52 week payment plans.'
  );

  useEffect(() => {
    if (savingBranding || savingSettings || savingHero) return;
    if (!dirtySettingsEditsRef.current) {
      setSettingsFormState(storeSettings);
    }
    if (
      !savingPricingConfig &&
      !confirmPricingModalOpen &&
      !pendingPricingToggleRef.current &&
      !dirtyPricingEditsRef.current &&
      !pricingSaveInFlightRef.current
    ) {
      setPricingConfigForm(normalizePricingConfig(storeSettings.instalmentPricingConfig));
    }
    setBrandingLogoUrl(logoUrl || DEFAULT_LOGO_URL);
    setBrandingFaviconUrl(faviconUrl || DEFAULT_FAVICON_URL);
    setBrandingAppIconUrl(storeSettings.appIconUrl || DEFAULT_APP_ICON_URL);
    if (!dirtyHeroEditsRef.current) {
      setHeroFormState({
        heroBadgeText: storeSettings.heroBadgeText || DEFAULT_HERO_SHOWCASE.heroBadgeText,
        heroEyebrowText: storeSettings.heroEyebrowText || DEFAULT_HERO_SHOWCASE.heroEyebrowText,
        heroTitleText: storeSettings.heroTitleText || DEFAULT_HERO_SHOWCASE.heroTitleText,
        heroMainImageUrl: storeSettings.heroMainImageUrl || DEFAULT_HERO_SHOWCASE.heroMainImageUrl,
        heroThumbOneUrl: storeSettings.heroThumbOneUrl || DEFAULT_HERO_SHOWCASE.heroThumbOneUrl,
        heroThumbOneAlt: storeSettings.heroThumbOneAlt || DEFAULT_HERO_SHOWCASE.heroThumbOneAlt,
        heroThumbTwoUrl: storeSettings.heroThumbTwoUrl || DEFAULT_HERO_SHOWCASE.heroThumbTwoUrl,
        heroThumbTwoAlt: storeSettings.heroThumbTwoAlt || DEFAULT_HERO_SHOWCASE.heroThumbTwoAlt,
        heroMetricOneLabel: storeSettings.heroMetricOneLabel || DEFAULT_HERO_SHOWCASE.heroMetricOneLabel,
        heroMetricOneValue: storeSettings.heroMetricOneValue || DEFAULT_HERO_SHOWCASE.heroMetricOneValue,
        heroMetricTwoLabel: storeSettings.heroMetricTwoLabel || DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel,
        heroMetricTwoValue: storeSettings.heroMetricTwoValue || DEFAULT_HERO_SHOWCASE.heroMetricTwoValue,
        heroMetricThreeLabel: storeSettings.heroMetricThreeLabel || DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel,
        heroMetricThreeValue: storeSettings.heroMetricThreeValue || DEFAULT_HERO_SHOWCASE.heroMetricThreeValue,
      });
    }
  }, [
    storeSettings,
    logoUrl,
    faviconUrl,
    savingBranding,
    savingSettings,
    savingHero,
    savingPricingConfig,
    confirmPricingModalOpen,
  ]);

  useEffect(() => {
    return () => {
      if (pricingAutoSaveTimerRef.current !== null) {
        window.clearTimeout(pricingAutoSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setFeaturedForm({
      ...DEFAULT_FEATURED_SECTION_IMAGES,
      ...featuredSectionImages,
    });
  }, [featuredSectionImages]);

  // Load staff-wide operational data from Supabase PostgreSQL when schema is ready
  const loadAdminSupabaseData = React.useCallback(async () => {
    if (
      !isStaff ||
      !supabase ||
      !supabaseSchemaReady ||
      staffRole === 'ad_hoc_staff' ||
      staffRole === 'technician'
    ) {
      return;
    }
    try {
      const [
        ordersRes,
        payRes,
        profilesRes,
        staffRes,
        permsRes,
        inqRes,
        auditRes,
        notifRes,
        refundRes,
      ] = await Promise.all([
        supabase
          .from('orders')
          .select(
            '*, order_items(*), instalment_plans(*), instalment_payments(*), delivery_records(*), installation_bookings(*)'
          )
          .order('created_at', { ascending: false }),
        supabase.from('payment_transactions').select('*').order('created_at', { ascending: false }),
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('admin_users').select('*').order('created_at', { ascending: false }),
        supabase.from('role_permissions').select('*'),
        supabase.from('inquiries').select('*').order('created_at', { ascending: false }),
        supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(250),
        supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(250),
        supabase.from('refund_requests').select('*').order('created_at', { ascending: false }),
      ]);

      if (!ordersRes.error && Array.isArray(ordersRes.data)) {
        const mappedOrders: Order[] = ordersRes.data.map((row: Record<string, unknown>) => {
          const rawItems = Array.isArray(row.order_items)
            ? (row.order_items as Array<Record<string, unknown>>)
            : [];
          const rawPays = Array.isArray(row.instalment_payments)
            ? (row.instalment_payments as Array<Record<string, unknown>>)
            : [];
          const planRaw = Array.isArray(row.instalment_plans)
            ? (row.instalment_plans[0] as Record<string, unknown> | undefined)
            : (row.instalment_plans as Record<string, unknown> | null | undefined);
          const deliveryRaw = Array.isArray(row.delivery_records)
            ? (row.delivery_records[0] as Record<string, unknown> | undefined)
            : (row.delivery_records as Record<string, unknown> | null | undefined);
          const installRaw = Array.isArray(row.installation_bookings)
            ? (row.installation_bookings[0] as Record<string, unknown> | undefined)
            : (row.installation_bookings as Record<string, unknown> | null | undefined);
          const schedule: InstalmentScheduleItem[] | undefined =
            rawPays.length > 0
              ? rawPays
                  .map((sp) => ({
                    instalmentNumber: Number(sp.instalment_number) || 1,
                    label: String(sp.label || `Instalment ${sp.instalment_number || 1}`),
                    dueDate: String(sp.due_date || '').split('T')[0],
                    amountNgn: Number(sp.amount_due_ngn) || 0,
                    status: (sp.status === 'PAID' || sp.status === 'AWAITING_VERIFICATION'
                      ? sp.status
                      : 'PENDING') as InstalmentScheduleItem['status'],
                    paidAt: sp.paid_at ? String(sp.paid_at).split('T')[0] : undefined,
                    paymentReference: sp.payment_reference
                      ? String(sp.payment_reference)
                      : undefined,
                  }))
                  .sort((a, b) => a.instalmentNumber - b.instalmentNumber)
              : undefined;
          const nextPendingDue = schedule?.find((s) => s.status !== 'PAID')?.dueDate;

          return {
            id: String(row.id),
            orderNumber: String(row.order_number || ''),
            userId: String(row.user_id || ''),
            customerName: String(row.customer_name || ''),
            customerEmail: String(row.customer_email || ''),
            customerPhone: String(row.customer_phone || ''),
            orderType: row.order_type === 'package_order' ? 'package_order' : 'product_order',
            items: rawItems.map((it) => ({
              productId: String(it.product_id || ''),
              name: String(it.product_name || ''),
              model: String(it.model || ''),
              category: (it.category || 'Solar Accessories') as ProductCategory,
              quantity: Number(it.quantity) || 1,
              unitPriceNgn: Number(it.unit_price_ngn) || 0,
              lineTotalNgn: Number(it.line_total_ngn) || 0,
            })),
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
            originalProductPriceNgn:
              Number(row.original_product_price_ngn) || Number(row.subtotal_ngn) || 0,
            approvedServiceChargePercent: Number(row.approved_service_charge_percent) || 0,
            serviceChargeNgn:
              Number(row.service_charge_ngn) || Number(row.instalment_surcharge_ngn) || 0,
            pricingSnapshot: (row.pricing_snapshot || null) as Order['pricingSnapshot'],
            monthlyInstalmentNgn: Number(row.monthly_instalment_ngn) || 0,
            initialDepositNgn: Number(row.initial_deposit_ngn) || 0,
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
            collectionBranchId: row.collection_branch_id
              ? String(row.collection_branch_id)
              : undefined,
            collectionBranchName: row.collection_branch_name
              ? String(row.collection_branch_name)
              : undefined,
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
            completedAt: installRaw?.completed_at
              ? String(installRaw.completed_at).split('T')[0]
              : undefined,
            nextPaymentDueDate:
              (planRaw?.next_due_date ? String(planRaw.next_due_date) : undefined) ||
              nextPendingDue ||
              '',
            schedule,
            acceptedPolicyAt: String(
              row.accepted_policy_at || row.created_at || new Date().toISOString()
            ),
            overrideApplied: Boolean(row.override_applied),
            overrideBy: row.override_by ? String(row.override_by) : undefined,
            overrideReason: row.override_reason ? String(row.override_reason) : undefined,
            refundStatus: (row.refund_status || 'NONE') as Order['refundStatus'],
            refundAmountNgn: Number(row.refund_amount_ngn) || 0,
            refundRequestedAt: row.refund_requested_at
              ? String(row.refund_requested_at)
              : undefined,
            refundNotes: row.refund_notes ? String(row.refund_notes) : undefined,
            flashSaleId: row.flash_sale_id ? String(row.flash_sale_id) : undefined,
            flashSaleDiscountNgn: Number(row.flash_sale_discount_ngn) || 0,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
          };
        });
        setOrders(mappedOrders);
      }

      if (!payRes.error && Array.isArray(payRes.data)) {
        setPayments(
          payRes.data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            receiptNumber: String(r.receipt_number || ''),
            reference: String(r.reference || ''),
            orderId: String(r.order_id || ''),
            orderNumber: String(r.order_number || ''),
            userId: String(r.user_id || ''),
            customerName: String(r.customer_name || ''),
            customerEmail: String(r.customer_email || ''),
            amountNgn: Number(r.amount_ngn) || 0,
            method: (r.method || 'bank_transfer') as PaymentRecord['method'],
            channel: r.channel ? String(r.channel) : undefined,
            status: (r.status || 'PENDING_VERIFICATION') as PaymentRecord['status'],
            instalmentNumber:
              r.instalment_number !== null && r.instalment_number !== undefined
                ? Number(r.instalment_number)
                : undefined,
            verifiedBy: maskVerifierIdentity(r.verified_by, r.status === 'VERIFIED'),
            notes: r.notes ? String(r.notes) : undefined,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }))
        );
      }

      if (!profilesRes.error && Array.isArray(profilesRes.data)) {
        setUsersList(
          profilesRes.data.map((r: Record<string, unknown>) => ({
            uid: String(r.id),
            displayName: String(r.display_name || ''),
            email: String(r.email || ''),
            phone: String(r.phone || ''),
            accountType: r.account_type === 'installer' ? 'installer' : 'end_user',
            installerNetworkJoined: Boolean(r.installer_network_joined),
            defaultAddress: String(r.default_address || ''),
            defaultCity: String(r.default_city || 'Ibadan'),
            defaultState: String(r.default_state || 'Oyo State'),
            disabled: Boolean(r.disabled),
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }))
        );
      }

      if (!staffRes.error && Array.isArray(staffRes.data)) {
        setStaffList(
          staffRes.data.map((r: Record<string, unknown>) => ({
            uid: String(r.profile_id || r.id),
            email: String(r.email || ''),
            displayName: String(r.display_name || ''),
            role: (r.role || 'sales_rep') as StaffRole,
            branch: String(r.branch || 'Head Office'),
            active: r.active !== false,
            canRegisterCustomers: Boolean(r.can_register_customers),
            addedBy: r.added_by ? String(r.added_by) : undefined,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }))
        );
      }

      if (!permsRes.error && Array.isArray(permsRes.data) && permsRes.data.length > 0) {
        const next = { ...DEFAULT_ROLE_PERMISSIONS };
        for (const row of permsRes.data as Array<Record<string, unknown>>) {
          const r = row.role as StaffRole | undefined;
          if (r && next[r]) {
            next[r] = {
              role: r,
              canManageProducts: Boolean(row.can_manage_products),
              canManagePackages: Boolean(row.can_manage_packages),
              canApproveInstalments: Boolean(row.can_approve_instalments),
              canVerifyPayments: Boolean(row.can_verify_payments),
              canScheduleDelivery: Boolean(row.can_schedule_delivery),
              canOverrideDeliveryLock: Boolean(row.can_override_delivery_lock),
              canManageStaff: Boolean(row.can_manage_staff),
              canEditSettings: Boolean(row.can_edit_settings),
              canRegisterCustomers:
                typeof row.can_register_customers === 'boolean'
                  ? row.can_register_customers
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canRegisterCustomers),
              canViewAssignedInstallations:
                typeof row.can_view_assigned_installations === 'boolean'
                  ? row.can_view_assigned_installations
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canViewAssignedInstallations),
              canViewRegistrationReports:
                typeof row.can_view_registration_reports === 'boolean'
                  ? row.can_view_registration_reports
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canViewRegistrationReports),
            };
          }
        }
        setRolePermsMap(next);
      }

      if (!inqRes.error && Array.isArray(inqRes.data)) {
        setInquiries(
          inqRes.data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            name: String(r.name || ''),
            email: String(r.email || ''),
            phone: String(r.phone || ''),
            branch: r.branch ? String(r.branch) : undefined,
            serviceType: r.service_type ? String(r.service_type) : undefined,
            message: String(r.message || ''),
            status: (r.status || 'NEW') as Inquiry['status'],
            createdAt: r.created_at,
          }))
        );
      }

      if (!auditRes.error && Array.isArray(auditRes.data)) {
        setAuditLogs(
          auditRes.data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            action: String(r.action || ''),
            actorUid: String(r.actor_uid || ''),
            actorEmail: String(r.actor_email || ''),
            actorRole: String(r.actor_role || ''),
            targetType: String(r.target_type || ''),
            targetId: String(r.target_id || ''),
            details: String(r.details || ''),
            reason: r.reason ? String(r.reason) : undefined,
            createdAt: r.created_at,
          }))
        );
      }

      if (!notifRes.error && Array.isArray(notifRes.data)) {
        setNotificationsList(
          notifRes.data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            userId: String(r.user_id || ''),
            recipientEmail: r.recipient_email ? String(r.recipient_email) : undefined,
            recipientPhone: r.recipient_phone ? String(r.recipient_phone) : undefined,
            type: String(r.type || ''),
            title: String(r.title || ''),
            message: String(r.message || ''),
            channel: (r.channel || 'in_app') as NotificationLog['channel'],
            status: (r.status || 'LOGGED') as NotificationLog['status'],
            orderId: r.order_id ? String(r.order_id) : undefined,
            isRead: Boolean(r.is_read),
            readAt: r.read_at ? String(r.read_at) : undefined,
            createdAt: r.created_at,
          }))
        );
      }

      if (!refundRes.error && Array.isArray(refundRes.data)) {
        setRefundRequests(
          refundRes.data.map((r: Record<string, unknown>) => ({
            id: String(r.id),
            orderId: String(r.order_id || ''),
            orderNumber: String(r.order_number || ''),
            userId: String(r.user_id || ''),
            customerName: String(r.customer_name || ''),
            customerEmail: String(r.customer_email || ''),
            customerPhone: r.customer_phone ? String(r.customer_phone) : undefined,
            amountRequestedNgn: Number(r.amount_requested_ngn) || 0,
            reason: String(r.reason || ''),
            bankName: String(r.bank_name || ''),
            accountNumber: String(r.account_number || ''),
            accountName: String(r.account_name || ''),
            status: (r.status || 'REQUESTED') as RefundRequest['status'],
            adminNotes: r.admin_notes ? String(r.admin_notes) : undefined,
            refundReference: r.refund_reference ? String(r.refund_reference) : undefined,
            processedBy: maskVerifierIdentity(r.processed_by, r.status === 'REFUNDED'),
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }))
        );
      }
    } catch {
      // Keep admin view resilient if transient query fails
    }
  }, [isStaff, staffRole, supabaseSchemaReady]);

  const loadServerStaffDirectory = React.useCallback(async () => {
    const allowedManage =
      isStaff &&
      (isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        (staffRole === 'manager' && Boolean(permissions?.canManageStaff)));
    if (!user || !allowedManage) return;
    try {
      const token = await user.getAccessToken();
      if (!token) return;
      const res = await fetch('/api/admin/staff-directory', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const json = (await res.json().catch(() => ({}))) as {
        staff?: Array<Record<string, unknown>>;
        permissions?: Array<Record<string, unknown>>;
      };
      if (Array.isArray(json.staff)) {
        setStaffList(
          json.staff.map((r) => ({
            uid: String(r.profile_id || r.id),
            email: String(r.email || ''),
            displayName: String(r.display_name || ''),
            role: (r.role || 'sales_rep') as StaffRole,
            branch: String(r.branch || 'Head Office'),
            active: r.active !== false,
            canRegisterCustomers: Boolean(r.can_register_customers),
            addedBy: r.added_by ? String(r.added_by) : undefined,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          }))
        );
      }
      if (Array.isArray(json.permissions) && json.permissions.length > 0) {
        const next = { ...DEFAULT_ROLE_PERMISSIONS };
        for (const row of json.permissions) {
          const r = row.role as StaffRole | undefined;
          if (r && next[r]) {
            next[r] = {
              role: r,
              canManageProducts: Boolean(row.can_manage_products),
              canManagePackages: Boolean(row.can_manage_packages),
              canApproveInstalments: Boolean(row.can_approve_instalments),
              canVerifyPayments: Boolean(row.can_verify_payments),
              canScheduleDelivery: Boolean(row.can_schedule_delivery),
              canOverrideDeliveryLock: Boolean(row.can_override_delivery_lock),
              canManageStaff: Boolean(row.can_manage_staff),
              canEditSettings: Boolean(row.can_edit_settings),
              canRegisterCustomers:
                typeof row.can_register_customers === 'boolean'
                  ? row.can_register_customers
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canRegisterCustomers),
              canViewAssignedInstallations:
                typeof row.can_view_assigned_installations === 'boolean'
                  ? row.can_view_assigned_installations
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canViewAssignedInstallations),
              canViewRegistrationReports:
                typeof row.can_view_registration_reports === 'boolean'
                  ? row.can_view_registration_reports
                  : Boolean(DEFAULT_ROLE_PERMISSIONS[r].canViewRegistrationReports),
            };
          }
        }
        setRolePermsMap(next);
      }
    } catch {
      // ignore fallback directory error
    }
  }, [user, isStaff, isSuperAdmin, staffRole, permissions?.canManageStaff]);

  useEffect(() => {
    void loadServerStaffDirectory();
  }, [loadServerStaffDirectory]);

  useEffect(() => {
    void loadAdminSupabaseData();
    const onRefresh = () => {
      void loadAdminSupabaseData();
    };
    window.addEventListener('offnot-refresh-store', onRefresh);
    return () => window.removeEventListener('offnot-refresh-store', onRefresh);
  }, [loadAdminSupabaseData]);

  const loadProductChangeRequests = React.useCallback(async () => {
    if (!user || !isStaff || (!isManagementStaff && !isBranchSalesRep)) return;
    setLoadingProductChangeRequests(true);
    try {
      const idToken = await user.getAccessToken();
      if (!idToken) return;
      const res = await fetch('/api/staff/product-change-requests', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return;
      const json = (await res.json().catch(() => ({}))) as {
        requests?: ProductChangeRequest[];
        pendingCount?: number;
      };
      const list = Array.isArray(json.requests) ? json.requests : [];
      setProductChangeRequests(list);
      setPendingProductApprovalsCount(Number(json.pendingCount) || 0);
    } catch {
      // ignore non-fatal background load
    } finally {
      setLoadingProductChangeRequests(false);
    }
  }, [user, isStaff, isManagementStaff, isBranchSalesRep]);

  useEffect(() => {
    void loadProductChangeRequests();
  }, [loadProductChangeRequests]);

  useEffect(() => {
    if (!isStaff || !supabase || !supabaseSchemaReady) return;
    const channel = supabase
      .channel('offnot_admin_dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () =>
        void loadAdminSupabaseData()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_transactions' }, () =>
        void loadAdminSupabaseData()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () =>
        void loadAdminSupabaseData()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'admin_users' }, () =>
        void loadAdminSupabaseData()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'refund_requests' }, () =>
        void loadAdminSupabaseData()
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'inquiries' }, () =>
        void loadAdminSupabaseData()
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'product_change_requests' },
        () => void loadProductChangeRequests()
      );
    let wasAdminRealtimeUnhealthy = false;
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        if (wasAdminRealtimeUnhealthy) {
          wasAdminRealtimeUnhealthy = false;
          void loadAdminSupabaseData();
          void loadProductChangeRequests();
        }
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        wasAdminRealtimeUnhealthy = true;
      }
    });
    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [isStaff, supabaseSchemaReady, loadAdminSupabaseData, loadProductChangeRequests]);

  const loadLaunchOverview = React.useCallback(async () => {
    if (
      !user ||
      !isStaff ||
      !(
        isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        staffRole === 'manager'
      )
    ) {
      return;
    }
    setLoadingLaunchOverview(true);
    setLaunchOverviewError('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/launch/overview', {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        launchState?: {
          storeStatus: StoreStatus;
          scheduledLaunchDate: string;
          scheduledLaunchTime: string;
          scheduledLaunchEnabled: boolean;
          launchAnnouncement: string;
          publishedAt: string | null;
        };
        readiness?: {
          emailConfigured: boolean;
          smsConfigured: boolean;
          canonicalUrl: string;
        };
        waitlistUsers?: Array<Record<string, unknown>>;
        pendingWaitlistCount?: number;
        notificationJobs?: Array<Record<string, unknown>>;
        auditLogs?: Array<Record<string, unknown>>;
      };
      if (res.ok && data.launchState) {
        setLaunchOverview({
          launchState: data.launchState,
          readiness: data.readiness || {
            emailConfigured: false,
            smsConfigured: false,
            canonicalUrl: OFFICIAL_PRODUCTION_URL,
          },
          waitlistUsers: data.waitlistUsers || [],
          pendingWaitlistCount: Number(data.pendingWaitlistCount) || 0,
          notificationJobs: data.notificationJobs || [],
          auditLogs: data.auditLogs || [],
        });
        setLaunchDateInput(data.launchState.scheduledLaunchDate || '2026-12-20');
        setLaunchTimeInput(data.launchState.scheduledLaunchTime || '09:00');
        setLaunchScheduleEnabled(Boolean(data.launchState.scheduledLaunchEnabled));
        setLaunchAnnouncementInput(
          data.launchState.launchAnnouncement ||
            'Welcome to the official OFFNOT ENERGY online solar store! Shop inverters, batteries, solar panels & flexible 1–12 month and 1–52 week payment plans.'
        );
      } else {
        setLaunchOverviewError(
          data.message || data.error || 'Unable to load Launch & Waitlist overview from server.'
        );
      }
    } catch (err) {
      setLaunchOverviewError(
        err instanceof Error ? err.message : 'Unable to reach Launch & Waitlist overview endpoint.'
      );
    } finally {
      setLoadingLaunchOverview(false);
    }
  }, [user, isStaff, isSuperAdmin, staffRole]);

  useEffect(() => {
    const allowedLaunchManager =
      isStaff &&
      (isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        staffRole === 'manager');
    if (allowedLaunchManager) {
      void loadLaunchOverview();
    }
  }, [tab, isStaff, isSuperAdmin, staffRole, loadLaunchOverview]);

  const branchScopedOrders = useMemo(() => {
    if (branchFilter === 'ALL') return orders;
    return orders.filter((o) => o.deliveryBranch === branchFilter);
  }, [orders, branchFilter]);

  const branchScopedInquiries = useMemo(() => {
    if (branchFilter === 'ALL') return inquiries;
    return inquiries.filter((i) => !i.branch || i.branch === branchFilter);
  }, [inquiries, branchFilter]);

  const metrics = useMemo(() => {
    const activeOrders = branchScopedOrders.filter(
      (o) =>
        o.orderStatus !== 'CANCELLED' &&
        o.orderStatus !== 'REJECTED' &&
        o.orderStatus !== 'REFUNDED'
    );
    const totalSales = activeOrders.reduce((s, o) => s + (o.totalAmountNgn || 0), 0);
    const totalRevenueCollected = branchScopedOrders
      .filter((o) => o.orderStatus !== 'REFUNDED')
      .reduce((s, o) => s + (o.amountPaidNgn || 0), 0);
    const totalOutstanding = activeOrders.reduce(
      (s, o) => s + (o.outstandingBalanceNgn || 0),
      0
    );
    const pendingOrders = branchScopedOrders.filter(
      (o) => o.orderStatus === 'PENDING_APPROVAL' || o.orderStatus === 'AWAITING_PAYMENT'
    ).length;
    const completedOrders = branchScopedOrders.filter((o) => o.orderStatus === 'COMPLETED').length;

    const todayIso = new Date().toISOString().split('T')[0];
    const overdueOrders = activeOrders.filter((o) => {
      if (o.outstandingBalanceNgn <= 0) return false;
      if (o.schedule && o.schedule.length > 0) {
        return o.schedule.some((s) => s.status === 'PENDING' && s.dueDate < todayIso);
      }
      return Boolean(o.nextPaymentDueDate && o.nextPaymentDueDate < todayIso);
    });

    const pendingTransfers = payments.filter((p) => p.status === 'PENDING_VERIFICATION');
    const pendingRefunds = refundRequests.filter(
      (r) => r.status === 'REQUESTED' || r.status === 'APPROVED'
    );
    const lowStockProducts = products.filter(
      (p) => !p.isDemo && p.stock <= (p.lowStockThreshold ?? 3)
    );

    const monthlyMap: Record<string, { orders: number; billed: number; collected: number }> = {};
    for (const ord of activeOrders) {
      const ms = toMs(ord.createdAt) || Date.parse(ord.acceptedPolicyAt) || Date.now();
      const dt = new Date(ms);
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      if (!monthlyMap[key]) monthlyMap[key] = { orders: 0, billed: 0, collected: 0 };
      monthlyMap[key].orders += 1;
      monthlyMap[key].billed += ord.totalAmountNgn || 0;
      monthlyMap[key].collected += ord.amountPaidNgn || 0;
    }
    const monthlyRows = Object.entries(monthlyMap).sort((a, b) => b[0].localeCompare(a[0]));

    return {
      totalSales,
      totalRevenueCollected,
      totalOutstanding,
      totalCustomers: customerUsersList.length,
      totalOrders: branchScopedOrders.length,
      pendingOrders,
      completedOrders,
      overdueOrders,
      pendingTransfers,
      pendingRefunds,
      lowStockProducts,
      monthlyRows,
    };
  }, [branchScopedOrders, payments, refundRequests, products, customerUsersList]);

  const periodAnalytics = useMemo(() => {
    const activeOrders = branchScopedOrders.filter(
      (o) =>
        o.orderStatus !== 'CANCELLED' &&
        o.orderStatus !== 'REJECTED' &&
        o.orderStatus !== 'REFUNDED'
    );

    const getBucket = (dt: Date): { key: string; label: string } => {
      if (analyticsPeriod === 'daily') {
        const y = dt.getFullYear();
        const m = String(dt.getMonth() + 1).padStart(2, '0');
        const d = String(dt.getDate()).padStart(2, '0');
        const key = `${y}-${m}-${d}`;
        const label = dt.toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
        return { key, label };
      }
      if (analyticsPeriod === 'weekly') {
        const utc = new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate()));
        const dayNum = utc.getUTCDay() || 7;
        utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
        const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
        const weekStart = new Date(dt);
        const weekday = weekStart.getDay() || 7;
        weekStart.setDate(weekStart.getDate() - weekday + 1);
        const key = `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
        const label = `${key} (${weekStart.toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
        })})`;
        return { key, label };
      }
      if (analyticsPeriod === 'yearly') {
        const y = String(dt.getFullYear());
        return { key: y, label: y };
      }
      const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const label = dt.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
      return { key, label };
    };

    const map: Record<
      string,
      { key: string; label: string; orders: number; billed: number; collected: number }
    > = {};

    for (const ord of activeOrders) {
      const ms = toMs(ord.createdAt) || Date.parse(ord.acceptedPolicyAt) || Date.now();
      const dt = new Date(ms);
      const { key, label } = getBucket(dt);
      if (!map[key]) map[key] = { key, label, orders: 0, billed: 0, collected: 0 };
      map[key].orders += 1;
      map[key].billed += ord.totalAmountNgn || 0;
      map[key].collected += ord.amountPaidNgn || 0;
    }

    const rows = Object.values(map)
      .sort((a, b) => b.key.localeCompare(a.key))
      .map((item) => {
        const outstanding = Math.max(0, item.billed - item.collected);
        const rate =
          item.billed > 0 ? Math.min(100, Math.round((item.collected / item.billed) * 100)) : 0;
        return { ...item, outstanding, rate };
      });

    const totalOrders = rows.reduce((s, r) => s + r.orders, 0);
    const totalBilled = rows.reduce((s, r) => s + r.billed, 0);
    const totalCollected = rows.reduce((s, r) => s + r.collected, 0);
    const totalOutstanding = Math.max(0, totalBilled - totalCollected);
    const overallRate =
      totalBilled > 0 ? Math.min(100, Math.round((totalCollected / totalBilled) * 100)) : 0;

    return {
      rows,
      totals: {
        orders: totalOrders,
        billed: totalBilled,
        collected: totalCollected,
        outstanding: totalOutstanding,
        rate: overallRate,
      },
    };
  }, [branchScopedOrders, analyticsPeriod]);

  // Automatic monthly Happy New Month trigger once each new month starts (after server settings confirm unsent)
  useEffect(() => {
    if (
      !user ||
      !isStaff ||
      !staffRole ||
      !isSuperAdmin ||
      !settingsLoadedFromServer ||
      loadingSettings ||
      customerUsersList.length === 0 ||
      sendingNewMonth
    ) {
      return;
    }
    if (storeSettings.autoHappyNewMonth === false) return;
    const now = new Date();
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    if (storeSettings.lastNewMonthSent === monthKey) return;
    try {
      if (localStorage.getItem('offnot_last_new_month_sent_v1') === monthKey) return;
    } catch {
      // ignore localStorage read errors
    }
    if (autoMonthlySentRef.current === monthKey) return;
    autoMonthlySentRef.current = monthKey;
    void autoHappyNewMonthFnRef.current?.(true);
  }, [
    user,
    isStaff,
    staffRole,
    isSuperAdmin,
    settingsLoadedFromServer,
    loadingSettings,
    customerUsersList.length,
    sendingNewMonth,
    storeSettings.autoHappyNewMonth,
    storeSettings.lastNewMonthSent,
  ]);

  // Automatic due-soon & overdue instalment payment reminder runner (placed strictly above early returns)
  useEffect(() => {
    if (!user || !isStaff || !staffRole || orders.length === 0) return;
    const allowedRole =
      isSuperAdmin ||
      staffRole === 'ceo' ||
      staffRole === 'managing_director' ||
      staffRole === 'manager' ||
      staffRole === 'accounts_staff';
    if (!allowedRole || storeSettings.autoPaymentReminders === false) return;
    const todayIso = new Date().toISOString().split('T')[0];
    if (autoReminderSentRef.current === todayIso) return;
    autoReminderSentRef.current = todayIso;
    void autoDueReminderFnRef.current?.(true);
  }, [
    user,
    isStaff,
    staffRole,
    isSuperAdmin,
    orders.length,
    storeSettings.autoPaymentReminders,
    storeSettings.reminderDaysBeforeDue,
  ]);

  // Ensure restored sessionStorage tab stays within the signed-in staff role's permitted views
  useEffect(() => {
    if (!isStaff || !staffRole) return;
    const allowed: Record<AdminTab, boolean> = {
      overview: true,
      orders: true,
      payments:
        Boolean(permissions?.canVerifyPayments || isSuperAdmin) ||
        isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        staffRole === 'manager' ||
        staffRole === 'accounts_staff',
      packages: Boolean(permissions?.canManagePackages || isSuperAdmin),
      products:
        isManagementStaff ||
        isBranchSalesRep ||
        Boolean(permissions?.canManageProducts || isSuperAdmin),
      'product-approvals': isManagementStaff,
      customers: true,
      registrations:
        canRegisterCustomers ||
        isManagementStaff ||
        Boolean(permissions?.canViewRegistrationReports),
      campaigns:
        isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        staffRole === 'manager',
      'flash-sales': isSuperAdmin,
      launch:
        isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        staffRole === 'manager',
      inquiries: true,
      staff:
        isSuperAdmin ||
        staffRole === 'ceo' ||
        staffRole === 'managing_director' ||
        (staffRole === 'manager' && Boolean(permissions?.canManageStaff)),
      settings: Boolean(permissions?.canEditSettings || isSuperAdmin),
      migrations: isSuperAdmin,
    };
    if (!allowed[tab]) {
      setTab('overview');
    }
  }, [isStaff, staffRole, isSuperAdmin, isManagementStaff, isBranchSalesRep, canRegisterCustomers, permissions, tab]);

  const runStaffReconciliation = React.useCallback(
    async (silent = false) => {
      if (!user || !isSuperAdmin || reconcilingStaff) return;
      setReconcilingStaff(true);
      if (!silent) {
        setErrorMsg('');
      }
      try {
        let converted = 0;
        let updatedRoles = 0;
        let cleanedCustomers = 0;

        const idToken = await user.getAccessToken();
        const res = await fetch('/api/admin/reconcile-staff', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
        });

        if (res.ok) {
          const data = (await res.json().catch(() => ({}))) as {
            convertedCount?: number;
            updatedRoleCount?: number;
            cleanedCustomerCount?: number;
          };
          converted = Number(data.convertedCount) || 0;
          updatedRoles = Number(data.updatedRoleCount) || 0;
          cleanedCustomers = Number(data.cleanedCustomerCount) || 0;
        } else if (res.status === 503 && supabase && supabaseSchemaReady) {
          // Fallback when server-side SUPABASE_SECRET_KEY is not configured in preview
          const existingStaffMap = new Map(
            staffList.map((s) => [s.email.trim().toLowerCase(), s])
          );

          for (const u of usersList) {
            const cleanEmail = (u.email || '').trim().toLowerCase();
            if (!cleanEmail) continue;
            const existing = existingStaffMap.get(cleanEmail);
            const cleanName = (u.displayName || '').trim();
            const isDomainStaff = isOfficialStaffEmail(cleanEmail);
            const isSimonIdentity =
              cleanEmail.includes('simon') || /\bsimon\b/i.test(cleanName);
            const isCeoIdentity =
              cleanEmail.startsWith('ceo@') ||
              cleanEmail.includes('ceo.') ||
              /\bceo\b/i.test(cleanName);

            if (!isDomainStaff && !existing && !isSimonIdentity && !isCeoIdentity) {
              continue;
            }

            const inferred = inferOffnotStaffRoleAndBranch(
              cleanEmail,
              cleanName,
              existing?.role,
              existing?.branch
            );
            const validUid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              u.uid
            )
              ? u.uid
              : null;

            const { data: matchedRow } = await supabase
              .from('admin_users')
              .select('id, profile_id, role, branch, active')
              .ilike('email', cleanEmail)
              .maybeSingle();

            if (matchedRow?.id) {
              if (
                matchedRow.role !== inferred.role ||
                (isDomainStaff && matchedRow.active === false) ||
                (!matchedRow.profile_id && validUid)
              ) {
                const { error: updErr } = await supabase
                  .from('admin_users')
                  .update({
                    role: inferred.role,
                    branch: inferred.branch,
                    active: true,
                    display_name: cleanName || existing?.displayName || cleanEmail.split('@')[0],
                    ...(validUid ? { profile_id: validUid } : {}),
                  })
                  .eq('id', matchedRow.id);
                if (!updErr) updatedRoles += 1;
              }
            } else if (isDomainStaff || isCeoIdentity || isSimonIdentity) {
              const payload = {
                profile_id: validUid,
                email: cleanEmail,
                display_name: cleanName || cleanEmail.split('@')[0] || 'OFFNOT Staff',
                role: inferred.role,
                branch: inferred.branch,
                active: true,
                added_by: user.uid,
              };
              const { error: insErr } = validUid
                ? await supabase
                    .from('admin_users')
                    .upsert(payload, { onConflict: 'profile_id' })
                : await supabase.from('admin_users').insert(payload);
              if (!insErr) converted += 1;
            }

            const classifyNow = new Date().toISOString();
            if (validUid) {
              const { error: markByUidErr } = await supabase
                .from('customers')
                .update({
                  is_staff_account: true,
                  staff_classified_at: classifyNow,
                  updated_at: classifyNow,
                })
                .eq('profile_id', validUid);
              if (!markByUidErr) cleanedCustomers += 1;
            }
            await supabase
              .from('customers')
              .update({
                is_staff_account: true,
                staff_classified_at: classifyNow,
                updated_at: classifyNow,
              })
              .ilike('email', cleanEmail);
          }

          for (const st of staffList) {
            const cleanEmail = (st.email || '').trim().toLowerCase();
            if (!cleanEmail) continue;
            const inferred = inferOffnotStaffRoleAndBranch(
              cleanEmail,
              st.displayName,
              st.role,
              st.branch
            );
            if (st.role !== inferred.role) {
              const { error: updErr } = await supabase
                .from('admin_users')
                .update({
                  role: inferred.role,
                  branch: inferred.branch,
                  active: true,
                })
                .ilike('email', cleanEmail);
              if (!updErr) updatedRoles += 1;
            }
            const classifyNow = new Date().toISOString();
            await supabase
              .from('customers')
              .update({
                is_staff_account: true,
                staff_classified_at: classifyNow,
                updated_at: classifyNow,
              })
              .ilike('email', cleanEmail);
          }
        } else {
          const errPayload = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(errPayload.message || 'Unable to reconcile staff accounts.');
        }

        window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
        await loadAdminSupabaseData();

        if (!silent || converted > 0 || updatedRoles > 0) {
          setErrorMsg('');
          setBannerMsg(
            `Staff directory synchronized: ${converted} converted to staff, ${updatedRoles} role(s) updated (CEO/MD rules applied), ${cleanedCustomers} historical customer row(s) classified as staff without deleting data.`
          );
          setTimeout(() => setBannerMsg(''), 6000);
        }
      } catch (err) {
        if (!silent) {
          setBannerMsg('');
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to reconcile @offnotenergy.com staff.'
          );
        }
      } finally {
        setReconcilingStaff(false);
      }
    },
    [
      user,
      isSuperAdmin,
      reconcilingStaff,
      supabaseSchemaReady,
      staffList,
      usersList,
      loadAdminSupabaseData,
    ]
  );

  useEffect(() => {
    if (
      !isSuperAdmin ||
      !supabaseSchemaReady ||
      autoReconciledRef.current ||
      (usersList.length === 0 && staffList.length === 0)
    ) {
      return;
    }

    const activeStaffEmails = new Set(
      staffList.filter((s) => s.active).map((s) => s.email.trim().toLowerCase())
    );
    const hasUnconvertedDomainStaff = usersList.some((u) => {
      const em = (u.email || '').trim().toLowerCase();
      return isOfficialStaffEmail(em) && !activeStaffEmails.has(em);
    });
    const hasRoleMismatch = staffList.some((s) => {
      const em = (s.email || '').trim().toLowerCase();
      const inferred = inferOffnotStaffRoleAndBranch(em, s.displayName, s.role, s.branch);
      return (
        (inferred.role === 'ceo' && s.role !== 'ceo') ||
        (inferred.role === 'managing_director' && s.role !== 'managing_director')
      );
    });

    if (hasUnconvertedDomainStaff || hasRoleMismatch) {
      autoReconciledRef.current = true;
      void runStaffReconciliation(true);
    }
  }, [isSuperAdmin, supabaseSchemaReady, usersList, staffList, runStaffReconciliation]);

  if (!authReady || (user && staffLoading && (!isStaff || !staffRole))) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <div className="w-9 h-9 rounded-full border-2 border-emerald-600 border-t-transparent animate-spin mx-auto" />
          <p className="text-sm text-slate-600 dark:text-slate-400">Loading page...</p>
        </div>
      </div>
    );
  }

  if (!user || !isStaff || !staffRole) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
          <ShieldAlert className="w-10 h-10 text-slate-400 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Page Not Available</h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            The requested page could not be displayed for your current session.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="px-5 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  if (staffRole === 'ad_hoc_staff') {
    return <AdHocStaffDashboard onNavigate={onNavigate} />;
  }

  if (staffRole === 'technician') {
    return <TechnicianDashboard onNavigate={onNavigate} />;
  }

  const showNotice = (msg: string) => {
    setErrorMsg('');
    setBannerMsg(msg);
    setTimeout(() => setBannerMsg(''), 6000);
  };

  const showError = (msg: string) => {
    setBannerMsg('');
    setErrorMsg(msg);
  };

  function validateStoreConfigPayloadSize(payload: Record<string, unknown>): string | null {
    const approxBytes = JSON.stringify({ ...payload, updatedAt: '' }).length;
    if (approxBytes > 780000) {
      return 'Combined branding and hero images exceed the safe configuration payload size (~780KB). Please compress or use direct image URLs.';
    }
    return null;
  }

  const refreshAllStoreAndAdmin = () => {
    window.dispatchEvent(new CustomEvent('offnot-refresh-store'));
    void loadAdminSupabaseData();
  };

  function assertWritableDb(): 'supabase' {
    if (!supabase) {
      throw new Error('Supabase database connection is not configured.');
    }
    if (!supabaseSchemaReady) {
      throw new Error(
        'Database tables are not initialized yet. Run Parts 1–3 from Settings → Database Schema Setup in your Supabase SQL Editor first, then click "Re-check Supabase Tables".'
      );
    }
    return 'supabase';
  }

  async function writeAuditLog(params: {
    action: string;
    targetType: string;
    targetId: string;
    details: string;
    reason?: string;
  }) {
    if (!user || !supabase || !supabaseSchemaReady) return;
    const id = `aud_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const safeTargetId =
      (params.targetId || 'record').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'record';
    const safeAction = (params.action || 'ACTION').trim().slice(0, 100) || 'ACTION';
    const safeTargetType = (params.targetType || 'record').trim().slice(0, 60) || 'record';
    const safeDetails =
      (params.details || 'Action recorded').trim().slice(0, 1000) || 'Action recorded';
    try {
      await supabase.from('audit_logs').insert({
        id,
        action: safeAction.length >= 2 ? safeAction : `${safeAction}_LOG`,
        actor_uid: profileId || user.uid,
        actor_email: (user.email || 'staff@offnotenergy.com').slice(0, 160),
        actor_role: (staffRole || 'staff').slice(0, 60),
        target_type: safeTargetType.length >= 2 ? safeTargetType : `${safeTargetType}_id`,
        target_id: safeTargetId,
        details: safeDetails.length >= 2 ? safeDetails : 'Updated record',
        reason: params.reason ? params.reason.slice(0, 500) : '',
      });
    } catch (err) {
      console.warn('Audit log write notice:', err);
    }
  }

  const handleSeedDemoCatalog = async () => {
    setSeeding(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      for (const prod of OFFNOT_PRODUCTS) {
        await supabase.from('products').upsert(
          {
            id: prod.id,
            category: prod.category,
            name: prod.name,
            model: prod.model,
            description: prod.description,
            specs: prod.specs,
            price_ngn: prod.priceNgn,
            installer_price_ngn: prod.installerPriceNgn ?? prod.priceNgn,
            allow_instalment: prod.allowInstalment !== false,
            warranty: prod.warranty || '',
            image_url: prod.imageUrl || '',
            is_best_seller: Boolean(prod.isBestSeller),
            is_published: prod.isPublished !== false,
            is_demo: false,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
        await supabase.from('inventory').upsert(
          {
            product_id: prod.id,
            stock_quantity: prod.stock ?? 10,
            low_stock_threshold: prod.lowStockThreshold ?? 3,
          },
          { onConflict: 'product_id', ignoreDuplicates: true }
        );
      }
      for (const pkg of OFFNOT_PACKAGES) {
        await supabase.from('solar_packages').upsert(
          {
            id: pkg.id,
            name: pkg.name,
            capacity_kva: pkg.capacityKva,
            inverter_capacity: pkg.inverterCapacity,
            battery_capacity: pkg.batteryCapacity,
            battery_technology: pkg.batteryTechnology,
            panel_quantity: pkg.panelQuantity,
            panel_wattage: pkg.panelWattage,
            accessories_included: pkg.accessoriesIncluded,
            installation_details: pkg.installationDetails,
            warranty_info: pkg.warrantyInfo,
            load_capacity: pkg.loadCapacity || '',
            description: pkg.description,
            price_ngn: pkg.priceNgn,
            instalment_surcharge_ngn: pkg.instalmentSurchargeNgn || 0,
            allowed_durations: pkg.allowedDurations || [...APPROVED_MONTHLY_DURATIONS],
            initial_deposit_percent: pkg.initialDepositPercent || 0,
            admin_charge_percent: pkg.adminChargePercent || 0,
            image_url: pkg.imageUrl || '',
            is_featured: Boolean(pkg.isFeatured),
            is_published: pkg.isPublished !== false,
            is_demo: false,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      }
      for (const [role, perms] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
        const { error: permSeedErr } = await supabase.from('role_permissions').upsert(
          {
            role,
            can_manage_products: perms.canManageProducts,
            can_manage_packages: perms.canManagePackages,
            can_approve_instalments: perms.canApproveInstalments,
            can_verify_payments: perms.canVerifyPayments,
            can_schedule_delivery: perms.canScheduleDelivery,
            can_override_delivery_lock: perms.canOverrideDeliveryLock,
            can_manage_staff: perms.canManageStaff,
            can_edit_settings: perms.canEditSettings,
            can_register_customers: Boolean(perms.canRegisterCustomers),
            can_view_assigned_installations: Boolean(perms.canViewAssignedInstallations),
            can_view_registration_reports: Boolean(perms.canViewRegistrationReports),
          },
          { onConflict: 'role', ignoreDuplicates: true }
        );
        if (permSeedErr && permSeedErr.message?.toLowerCase().includes('column')) {
          await supabase.from('role_permissions').upsert(
            {
              role,
              can_manage_products: perms.canManageProducts,
              can_manage_packages: perms.canManagePackages,
              can_approve_instalments: perms.canApproveInstalments,
              can_verify_payments: perms.canVerifyPayments,
              can_schedule_delivery: perms.canScheduleDelivery,
              can_override_delivery_lock: perms.canOverrideDeliveryLock,
              can_manage_staff: perms.canManageStaff,
              can_edit_settings: perms.canEditSettings,
            },
            { onConflict: 'role', ignoreDuplicates: true }
          );
        }
      }
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'SEED_CATALOG',
        targetType: 'settings',
        targetId: 'storeConfig',
        details: `Synced missing OFFNOT ENERGY catalog items and role permissions without touching existing uploaded photos.`,
      });
      showNotice(
        `Synced missing OFFNOT ENERGY catalog items while preserving all uploaded product & package photos.`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to sync catalog.');
    } finally {
      setSeeding(false);
    }
  };

  const handleSyncOfficialCatalog = async () => {
    if (syncingCatalog) return;
    setSyncingCatalog(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      for (const prod of OFFNOT_PRODUCTS) {
        await supabase.from('products').upsert(
          {
            id: prod.id,
            category: prod.category,
            name: prod.name,
            model: prod.model,
            description: prod.description,
            specs: prod.specs,
            price_ngn: prod.priceNgn,
            installer_price_ngn: prod.installerPriceNgn ?? prod.priceNgn,
            allow_instalment: prod.allowInstalment !== false,
            warranty: prod.warranty || '',
            image_url: prod.imageUrl || '',
            is_best_seller: Boolean(prod.isBestSeller),
            is_published: prod.isPublished !== false,
            is_demo: false,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
        await supabase.from('inventory').upsert(
          {
            product_id: prod.id,
            stock_quantity: prod.stock ?? 10,
            low_stock_threshold: prod.lowStockThreshold ?? 3,
          },
          { onConflict: 'product_id', ignoreDuplicates: true }
        );
      }
      for (const pkg of OFFNOT_PACKAGES) {
        await supabase.from('solar_packages').upsert(
          {
            id: pkg.id,
            name: pkg.name,
            capacity_kva: pkg.capacityKva,
            inverter_capacity: pkg.inverterCapacity,
            battery_capacity: pkg.batteryCapacity,
            battery_technology: pkg.batteryTechnology,
            panel_quantity: pkg.panelQuantity,
            panel_wattage: pkg.panelWattage,
            accessories_included: pkg.accessoriesIncluded,
            installation_details: pkg.installationDetails,
            warranty_info: pkg.warrantyInfo,
            load_capacity: pkg.loadCapacity || '',
            description: pkg.description,
            price_ngn: pkg.priceNgn,
            instalment_surcharge_ngn: pkg.instalmentSurchargeNgn || 0,
            allowed_durations: pkg.allowedDurations || [...APPROVED_MONTHLY_DURATIONS],
            initial_deposit_percent: pkg.initialDepositPercent || 0,
            admin_charge_percent: pkg.adminChargePercent || 0,
            image_url: pkg.imageUrl || '',
            is_featured: Boolean(pkg.isFeatured),
            is_published: pkg.isPublished !== false,
            is_demo: false,
          },
          { onConflict: 'id', ignoreDuplicates: true }
        );
      }
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'SYNC_OFFICIAL_PRODUCTS',
        targetType: 'products',
        targetId: 'offnot_catalog',
        details: `Synced ${OFFNOT_PRODUCTS.length} OFFNOT ENERGY products and ${OFFNOT_PACKAGES.length} official solar packages.`,
      });
      showNotice(
        `Synced ${OFFNOT_PRODUCTS.length} OFFNOT ENERGY products & ${OFFNOT_PACKAGES.length} official solar packages!`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to sync OFFNOT catalog.');
    } finally {
      setSyncingCatalog(false);
    }
  };

  // Effective capabilities based on sole Super Admin / Role Permissions
  const canEditCatalogDirectly = Boolean(isManagementStaff);
  const canProposeCatalogUpdates = Boolean(isBranchSalesRep && !isManagementStaff);
  const canManageProducts = Boolean(
    isManagementStaff || isBranchSalesRep || permissions?.canManageProducts || isSuperAdmin
  );
  const canManagePackages = Boolean(permissions?.canManagePackages || isSuperAdmin);
  const canApproveInstalments = Boolean(permissions?.canApproveInstalments || isSuperAdmin);
  const canVerifyPayments = Boolean(permissions?.canVerifyPayments || isSuperAdmin);
  const canProcessRefunds =
    isSuperAdmin ||
    staffRole === 'ceo' ||
    staffRole === 'managing_director' ||
    staffRole === 'manager' ||
    staffRole === 'accounts_staff';
  const canScheduleDelivery = Boolean(permissions?.canScheduleDelivery || isSuperAdmin);
  const canOverrideDeliveryLock = isSuperAdmin;
  const canManageStaff =
    isSuperAdmin ||
    staffRole === 'ceo' ||
    staffRole === 'managing_director' ||
    (staffRole === 'manager' && Boolean(permissions?.canManageStaff));
  const canViewRegistrationReports =
    isManagementStaff || Boolean(permissions?.canViewRegistrationReports);
  const canSendCampaigns =
    isSuperAdmin ||
    staffRole === 'ceo' ||
    staffRole === 'managing_director' ||
    staffRole === 'manager';
  const canManageLaunch = canSendCampaigns;
  const canEditSettings = Boolean(permissions?.canEditSettings || isSuperAdmin);

  function buildCleanStoreSettingsPayload(
    overrides: Partial<StoreSetting> = {},
    includeBranding = false
  ) {
    const safeNum = (val: unknown, fallback: number, minVal: number, maxVal?: number) => {
      const parsed = Number(val);
      if (!Number.isFinite(parsed)) return fallback;
      const clampedMin = Math.max(minVal, parsed);
      return typeof maxVal === 'number' ? Math.min(maxVal, clampedMin) : clampedMin;
    };

    const merged: StoreSetting = {
      ...DEFAULT_STORE_SETTINGS,
      ...storeSettings,
      ...settingsForm,
      ...overrides,
    };

    const cleanSocialLinks: SocialLinkConfig[] = (merged.socialLinks || [])
      .slice(0, 10)
      .map((s, idx) => ({
        id: (s.id || `social_${idx}_${Date.now()}`).slice(0, 80),
        platform: s.platform || 'facebook',
        label: (s.label || s.platform || 'Social').trim().slice(0, 40),
        handle: (s.handle || '').trim().slice(0, 80),
        url: sanitizeHttpUrl(s.url, '').slice(0, 300),
        enabled: Boolean(s.enabled),
      }));

    const cleanBranches: StoreBranch[] = (merged.branches || [])
      .filter((b) => Boolean((b.name || '').trim()))
      .slice(0, 25)
      .map((b, idx) => ({
        id: (b.id || `branch_${idx}_${Date.now()}`).slice(0, 80),
        name: b.name.trim().slice(0, 80),
        label: (b.label || b.name).trim().slice(0, 120),
        address: (b.address || '').trim().slice(0, 240),
        phone: (b.phone || '').trim().slice(0, 40),
        hours: (b.hours || 'Mon – Sat · 8:00 AM – 6:00 PM').trim().slice(0, 80),
        ...(typeof b.lat === 'number' && Number.isFinite(b.lat) ? { lat: b.lat } : {}),
        ...(typeof b.lng === 'number' && Number.isFinite(b.lng) ? { lng: b.lng } : {}),
        isHeadOffice: Boolean(b.isHeadOffice),
      }));

    const cleanRefundReasons = Array.isArray(merged.refundReasons)
      ? merged.refundReasons.map((r) => String(r).trim()).filter(Boolean).slice(0, 25)
      : [];

    const normalizedPricingCfg = normalizePricingConfig(
      isSuperAdmin
        ? pricingConfigForm || merged.instalmentPricingConfig
        : merged.instalmentPricingConfig
    );
    const derivedAllowedDurations = APPROVED_MONTHLY_DURATIONS.filter(
      (m) => normalizedPricingCfg.monthlyRates[String(m)]?.active
    );

    const baseFields = {
      id: 'storeConfig',
      allowedDurations: derivedAllowedDurations,
      defaultInitialDepositPercent: 0,
      defaultAdminChargePercent: 0,
      monthlyMarkupPercent: 0,
      weeklyMarkupPercent: 0,
      instalmentPricingConfig: normalizedPricingCfg,
      minProductInstalmentNgn: Math.round(
        safeNum(merged.minProductInstalmentNgn ?? 100000, 100000, 0)
      ),
      gracePeriodDays: 0,
      autoPaymentReminders: merged.autoPaymentReminders !== false,
      reminderDaysBeforeDue: Math.round(safeNum(merged.reminderDaysBeforeDue ?? 3, 3, 0, 30)),
      paymentReminderTemplate: (
        merged.paymentReminderTemplate ||
        DEFAULT_STORE_SETTINGS.paymentReminderTemplate ||
        ''
      )
        .trim()
        .slice(0, 2000),
      bankName: (merged.bankName || '').trim().slice(0, 120),
      bankAccountName: (merged.bankAccountName || '').trim().slice(0, 160),
      bankAccountNumber: (merged.bankAccountNumber || '').trim().slice(0, 30),
      supportPhone: (merged.supportPhone || '').trim().slice(0, 40),
      supportWhatsApp: (merged.supportWhatsApp || '').trim().slice(0, 40),
      supportEmail: (merged.supportEmail || '').trim().slice(0, 160),
      companyTagline: (merged.companyTagline || '').trim().slice(0, 200),
      socialLinks: cleanSocialLinks,
      branches: cleanBranches,
      instalmentTerms: (merged.instalmentTerms || '').trim().slice(0, 5000),
      warrantyPolicy: (merged.warrantyPolicy || '').trim().slice(0, 5000),
      returnPolicy: (merged.returnPolicy || '').trim().slice(0, 5000),
      privacyPolicy: (merged.privacyPolicy || '').trim().slice(0, 5000),
      termsAndConditions: (merged.termsAndConditions || '').trim().slice(0, 5000),
      refundReasons: cleanRefundReasons.length > 0 ? cleanRefundReasons : DEFAULT_REFUND_REASONS,
      refundPolicySummary: (
        merged.refundPolicySummary || DEFAULT_REFUND_POLICY_SUMMARY
      )
        .trim()
        .slice(0, 3000),
      autoHappyNewMonth: merged.autoHappyNewMonth !== false,
      happyNewMonthMessage: (merged.happyNewMonthMessage || '').trim().slice(0, 2000),
      lastNewMonthSent: (merged.lastNewMonthSent || '').trim().slice(0, 20),
      updatedAt: new Date().toISOString(),
    };

    const whatsappFields = isSuperAdmin
      ? {
          autoWhatsAppWelcome: merged.autoWhatsAppWelcome !== false,
          whatsAppProvider: (merged.whatsAppProvider || 'meta_cloud') as
            | 'meta_cloud'
            | 'termii'
            | 'webhook',
          whatsAppPhoneNumberId: (merged.whatsAppPhoneNumberId || '').trim().slice(0, 120),
          whatsAppSenderId: (merged.whatsAppSenderId || 'OFFNOT').trim().slice(0, 80),
          whatsAppWelcomeTemplate: (
            merged.whatsAppWelcomeTemplate ||
            DEFAULT_STORE_SETTINGS.whatsAppWelcomeTemplate ||
            ''
          )
            .trim()
            .slice(0, 2000),
        }
      : {};

    if (!includeBranding) return { ...baseFields, ...whatsappFields };

    const activeLogoUrl = sanitizeAssetUrl(
      overrides.logoUrl ?? brandingLogoUrl ?? logoUrl ?? DEFAULT_LOGO_URL,
      DEFAULT_LOGO_URL
    );
    const activeFaviconUrl = sanitizeAssetUrl(
      overrides.faviconUrl ?? brandingFaviconUrl ?? faviconUrl ?? DEFAULT_FAVICON_URL,
      DEFAULT_FAVICON_URL
    );
    const activeAppIconUrl = sanitizeAssetUrl(
      overrides.appIconUrl ?? brandingAppIconUrl ?? storeSettings.appIconUrl ?? DEFAULT_APP_ICON_URL,
      DEFAULT_APP_ICON_URL
    );

    return {
      ...baseFields,
      ...whatsappFields,
      logoUrl: activeLogoUrl,
      faviconUrl: activeFaviconUrl,
      appIconUrl: activeAppIconUrl,
      heroBadgeText:
        (overrides.heroBadgeText ?? heroForm.heroBadgeText ?? storeSettings.heroBadgeText ?? DEFAULT_HERO_SHOWCASE.heroBadgeText)
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroBadgeText,
      heroEyebrowText:
        (
          overrides.heroEyebrowText ??
          heroForm.heroEyebrowText ??
          storeSettings.heroEyebrowText ??
          DEFAULT_HERO_SHOWCASE.heroEyebrowText
        )
          .trim()
          .slice(0, 120) || DEFAULT_HERO_SHOWCASE.heroEyebrowText,
      heroTitleText:
        (
          overrides.heroTitleText ??
          heroForm.heroTitleText ??
          storeSettings.heroTitleText ??
          DEFAULT_HERO_SHOWCASE.heroTitleText
        )
          .trim()
          .slice(0, 220) || DEFAULT_HERO_SHOWCASE.heroTitleText,
      heroMainImageUrl: sanitizeAssetUrl(
        overrides.heroMainImageUrl ??
          heroForm.heroMainImageUrl ??
          storeSettings.heroMainImageUrl ??
          DEFAULT_HERO_SHOWCASE.heroMainImageUrl,
        DEFAULT_HERO_SHOWCASE.heroMainImageUrl
      ),
      heroThumbOneUrl: sanitizeAssetUrl(
        overrides.heroThumbOneUrl ?? heroForm.heroThumbOneUrl ?? storeSettings.heroThumbOneUrl ?? '',
        ''
      ),
      heroThumbOneAlt: (
        overrides.heroThumbOneAlt ??
        heroForm.heroThumbOneAlt ??
        storeSettings.heroThumbOneAlt ??
        ''
      )
        .trim()
        .slice(0, 120),
      heroThumbTwoUrl: sanitizeAssetUrl(
        overrides.heroThumbTwoUrl ?? heroForm.heroThumbTwoUrl ?? storeSettings.heroThumbTwoUrl ?? '',
        ''
      ),
      heroThumbTwoAlt: (
        overrides.heroThumbTwoAlt ??
        heroForm.heroThumbTwoAlt ??
        storeSettings.heroThumbTwoAlt ??
        ''
      )
        .trim()
        .slice(0, 120),
      heroMetricOneLabel:
        (
          overrides.heroMetricOneLabel ??
          heroForm.heroMetricOneLabel ??
          storeSettings.heroMetricOneLabel ??
          DEFAULT_HERO_SHOWCASE.heroMetricOneLabel
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricOneLabel,
      heroMetricOneValue:
        (
          overrides.heroMetricOneValue ??
          heroForm.heroMetricOneValue ??
          storeSettings.heroMetricOneValue ??
          DEFAULT_HERO_SHOWCASE.heroMetricOneValue
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricOneValue,
      heroMetricTwoLabel:
        (
          overrides.heroMetricTwoLabel ??
          heroForm.heroMetricTwoLabel ??
          storeSettings.heroMetricTwoLabel ??
          DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel,
      heroMetricTwoValue:
        (
          overrides.heroMetricTwoValue ??
          heroForm.heroMetricTwoValue ??
          storeSettings.heroMetricTwoValue ??
          DEFAULT_HERO_SHOWCASE.heroMetricTwoValue
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricTwoValue,
      heroMetricThreeLabel:
        (
          overrides.heroMetricThreeLabel ??
          heroForm.heroMetricThreeLabel ??
          storeSettings.heroMetricThreeLabel ??
          DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel,
      heroMetricThreeValue:
        (
          overrides.heroMetricThreeValue ??
          heroForm.heroMetricThreeValue ??
          storeSettings.heroMetricThreeValue ??
          DEFAULT_HERO_SHOWCASE.heroMetricThreeValue
        )
          .trim()
          .slice(0, 80) || DEFAULT_HERO_SHOWCASE.heroMetricThreeValue,
    };
  }

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  function buildSupabaseStoreSettingsRow(
    overrides: Partial<StoreSetting> = {},
    includeBranding = false
  ): Record<string, unknown> {
    const clean = buildCleanStoreSettingsPayload(overrides, includeBranding) as Record<string, unknown>;
    const currentHeroConfig = {
      heroBadgeText: storeSettings.heroBadgeText || DEFAULT_HERO_SHOWCASE.heroBadgeText,
      heroEyebrowText: storeSettings.heroEyebrowText || DEFAULT_HERO_SHOWCASE.heroEyebrowText,
      heroTitleText: storeSettings.heroTitleText || DEFAULT_HERO_SHOWCASE.heroTitleText,
      heroMainImageUrl: storeSettings.heroMainImageUrl || DEFAULT_HERO_SHOWCASE.heroMainImageUrl,
      heroThumbOneUrl: storeSettings.heroThumbOneUrl || '',
      heroThumbOneAlt: storeSettings.heroThumbOneAlt || '',
      heroThumbTwoUrl: storeSettings.heroThumbTwoUrl || '',
      heroThumbTwoAlt: storeSettings.heroThumbTwoAlt || '',
      heroMetricOneLabel: storeSettings.heroMetricOneLabel || DEFAULT_HERO_SHOWCASE.heroMetricOneLabel,
      heroMetricOneValue: storeSettings.heroMetricOneValue || DEFAULT_HERO_SHOWCASE.heroMetricOneValue,
      heroMetricTwoLabel: storeSettings.heroMetricTwoLabel || DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel,
      heroMetricTwoValue: storeSettings.heroMetricTwoValue || DEFAULT_HERO_SHOWCASE.heroMetricTwoValue,
      heroMetricThreeLabel:
        storeSettings.heroMetricThreeLabel || DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel,
      heroMetricThreeValue:
        storeSettings.heroMetricThreeValue || DEFAULT_HERO_SHOWCASE.heroMetricThreeValue,
    };

    const filteredDurations = (clean.allowedDurations as number[]).filter(
      (n) => n >= 1 && n <= MAX_MONTHLY_DURATION
    );
    const row: Record<string, unknown> = {
      id: 'storeConfig',
      ...(isSuperAdmin
        ? {
            allowed_durations: Array.isArray(clean.allowedDurations)
              ? filteredDurations
              : [...APPROVED_MONTHLY_DURATIONS],
            default_initial_deposit_percent: clean.defaultInitialDepositPercent,
            default_admin_charge_percent: clean.defaultAdminChargePercent,
            monthly_markup_percent: clean.monthlyMarkupPercent,
            instalment_pricing_config: clean.instalmentPricingConfig,
            min_product_instalment_ngn: clean.minProductInstalmentNgn,
          }
        : {}),
      grace_period_days: clean.gracePeriodDays,
      auto_payment_reminders: clean.autoPaymentReminders,
      reminder_days_before_due: clean.reminderDaysBeforeDue,
      payment_reminder_template: clean.paymentReminderTemplate,
      bank_name: clean.bankName,
      bank_account_name: clean.bankAccountName,
      bank_account_number: clean.bankAccountNumber,
      support_phone: clean.supportPhone,
      support_whatsapp: clean.supportWhatsApp,
      support_email: clean.supportEmail,
      company_tagline: clean.companyTagline,
      social_links: clean.socialLinks,
      branches: clean.branches,
      instalment_terms: clean.instalmentTerms,
      warranty_policy: clean.warrantyPolicy,
      return_policy: clean.returnPolicy,
      privacy_policy: clean.privacyPolicy,
      terms_and_conditions: clean.termsAndConditions,
      refund_reasons: clean.refundReasons,
      refund_policy_summary: clean.refundPolicySummary,
      auto_happy_new_month: clean.autoHappyNewMonth,
      happy_new_month_message: clean.happyNewMonthMessage,
      last_new_month_sent: clean.lastNewMonthSent,
      hero_config: {
        ...currentHeroConfig,
        ...(includeBranding
          ? {
              heroBadgeText: clean.heroBadgeText,
              heroEyebrowText: clean.heroEyebrowText,
              heroTitleText: clean.heroTitleText,
              heroMainImageUrl: clean.heroMainImageUrl,
              heroThumbOneUrl: clean.heroThumbOneUrl,
              heroThumbOneAlt: clean.heroThumbOneAlt,
              heroThumbTwoUrl: clean.heroThumbTwoUrl,
              heroThumbTwoAlt: clean.heroThumbTwoAlt,
              heroMetricOneLabel: clean.heroMetricOneLabel,
              heroMetricOneValue: clean.heroMetricOneValue,
              heroMetricTwoLabel: clean.heroMetricTwoLabel,
              heroMetricTwoValue: clean.heroMetricTwoValue,
              heroMetricThreeLabel: clean.heroMetricThreeLabel,
              heroMetricThreeValue: clean.heroMetricThreeValue,
            }
          : {}),
        _instalmentPricingConfig: isSuperAdmin
          ? clean.instalmentPricingConfig
          : normalizePricingConfig(storeSettings.instalmentPricingConfig),
        _refundReasons: clean.refundReasons,
        _refundPolicySummary: clean.refundPolicySummary,
        _launchConfig: {
          storeStatus: storeSettings.storeStatus || 'PRE-LAUNCH',
          scheduledLaunchDate: storeSettings.scheduledLaunchDate || '2026-12-20',
          scheduledLaunchTime: storeSettings.scheduledLaunchTime || '09:00',
          scheduledLaunchEnabled: storeSettings.scheduledLaunchEnabled !== false,
          launchAnnouncement: storeSettings.launchAnnouncement || '',
          publishedAt: storeSettings.publishedAt || null,
        },
        _paymentConfig: {
          bankTransferEnabled: Boolean(
            overrides.bankTransferEnabled !== undefined
              ? overrides.bankTransferEnabled
              : storeSettings.bankTransferEnabled
          ),
        },
        _deliveryZones: normalizeDeliveryZones(storeSettings.deliveryZones),
      },
    };
    if (isSuperAdmin) {
      row.auto_whatsapp_welcome = clean.autoWhatsAppWelcome;
      row.whatsapp_provider = clean.whatsAppProvider;
      row.whatsapp_phone_number_id = clean.whatsAppPhoneNumberId;
      row.whatsapp_sender_id = clean.whatsAppSenderId;
      row.whatsapp_welcome_template = clean.whatsAppWelcomeTemplate;
      row.bank_transfer_enabled = Boolean(
        overrides.bankTransferEnabled !== undefined
          ? overrides.bankTransferEnabled
          : storeSettings.bankTransferEnabled
      );
    }
    if (includeBranding) {
      row.logo_url = clean.logoUrl;
      row.favicon_url = clean.faviconUrl;
      row.app_icon_url = clean.appIconUrl;
    }
    return row;
  }

  async function upsertStoreSettingsSafe(row: Record<string, unknown>) {
    if (!supabase) throw new Error('Supabase database connection is not configured.');
    const payload: Record<string, unknown> = { ...row };
    const optionalCols = [
      'instalment_pricing_config',
      'delivery_zones',
      'refund_reasons',
      'refund_policy_summary',
      'bank_transfer_enabled',
      'store_status',
      'scheduled_launch_date',
      'scheduled_launch_time',
      'scheduled_launch_enabled',
      'launch_announcement',
      'published_at',
      'published_by',
    ];
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const { error } = await supabase
        .from('store_settings')
        .upsert(payload, { onConflict: 'id' });
      if (!error) return;
      const msg = error.message || '';
      const code = (error as { code?: string }).code || '';
      const isMissingCol =
        code === 'PGRST204' ||
        code === '42703' ||
        /column .* does not exist/i.test(msg) ||
        /could not find the .* column/i.test(msg);
      if (!isMissingCol) {
        throw new Error(msg || 'Unable to save store settings.');
      }
      let strippedAny = false;
      for (const col of optionalCols) {
        if (col in payload && (msg.includes(col) || code === 'PGRST204')) {
          delete payload[col];
          strippedAny = true;
          if (msg.includes(col)) break;
        }
      }
      if (!strippedAny) {
        throw new Error(msg || 'Unable to save store settings.');
      }
    }
  }

  // --- Bulk Customer Broadcast Helper (Email + In-App Notifications) ---
  async function broadcastToAllCustomers(params: {
    subject: string;
    message: string;
    campaignType: 'happy_new_month' | 'new_product' | 'announcement';
    notifType: string;
  }): Promise<{
    sentCount: number;
    inAppSavedCount: number;
    totalRecipients: number;
    emailConfigured: boolean;
    note?: string;
  }> {
    if (!user) throw new Error('You must be signed in.');
    const safeTitle = params.subject.trim().slice(0, 160);
    const safeBody = params.message.trim().slice(0, 4000);
    const safeNotifMessage = safeBody.slice(0, 1500);
    const safeType = (params.notifType || 'ANNOUNCEMENT').trim().slice(0, 80);

    if (safeTitle.length < 2) {
      throw new Error('Campaign subject must be at least 2 characters.');
    }
    if (safeBody.length < 2) {
      throw new Error('Campaign message must be at least 2 characters.');
    }

    let sourceUsers = customerUsersList;
    if (sourceUsers.length === 0) {
      try {
        if (supabase && supabaseSchemaReady) {
          const { data: rows } = await supabase.from('profiles').select('*');
          if (Array.isArray(rows)) {
            const loadedUsers: UserProfile[] = rows.map((r: Record<string, unknown>) => ({
              uid: String(r.id),
              displayName: String(r.display_name || ''),
              email: String(r.email || ''),
              phone: String(r.phone || ''),
              accountType: r.account_type === 'installer' ? 'installer' : 'end_user',
            }));
            setUsersList(loadedUsers);
            sourceUsers = loadedUsers.filter((u) => isCustomerAccountRecord(u, staffList));
          }
        }
      } catch {
        // handled below if empty
      }
    }

    const recipients = sourceUsers
      .filter(
        (u) =>
          Boolean(u.uid && /^[a-zA-Z0-9_-]{1,128}$/.test(u.uid)) &&
          isCustomerAccountRecord(u, staffList)
      )
      .map((u) => ({
        uid: u.uid,
        email: typeof u.email === 'string' && u.email.includes('@') ? u.email.trim() : '',
        phone: typeof u.phone === 'string' ? u.phone.trim().slice(0, 32) : '',
        name: (u.displayName || 'Valued Customer').trim() || 'Valued Customer',
      }));

    if (recipients.length === 0) {
      throw new Error('No registered customer accounts found yet.');
    }

    const emailRecipients = recipients.filter((r) => Boolean(r.email));
    let sentCount = 0;
    let emailConfigured = Boolean(gatewayConfig?.emailConfigured);
    let note: string | undefined;

    if (emailRecipients.length > 0) {
      const postBroadcast = async (forceRefresh: boolean) => {
        const idToken = await user.getAccessToken(forceRefresh);
        return fetch('/api/notifications/broadcast', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            subject: safeTitle,
            message: safeBody,
            campaignType: params.campaignType,
            recipients: emailRecipients.map((r) => ({ email: r.email, name: r.name })),
          }),
        });
      };

      try {
        let resp = await postBroadcast(false);
        if (resp.status === 401) {
          resp = await postBroadcast(true);
        }
        const rawBody = (await resp.json().catch(() => ({}))) as {
          sentCount?: number;
          failedCount?: number;
          emailConfigured?: boolean;
          note?: string;
          message?: string;
        };
        if (resp.ok) {
          sentCount = rawBody.sentCount ?? 0;
          emailConfigured = Boolean(rawBody.emailConfigured);
          note = rawBody.note;
        } else {
          note = rawBody.message || `Email broadcast endpoint returned HTTP ${resp.status}.`;
        }
      } catch (fetchErr) {
        note =
          fetchErr instanceof Error
            ? `Email request failed (${fetchErr.message}); falling back to dashboard alerts.`
            : 'Email server unavailable; falling back to dashboard alerts.';
      }
    } else {
      note = 'Registered users had no email addresses; sending in-app dashboard alerts.';
    }

    const baseTs = Date.now();
    const channel: 'email' | 'in_app' = sentCount > 0 ? 'email' : 'in_app';
    const notifStatus: 'SENT' | 'LOGGED' = sentCount > 0 ? 'SENT' : 'LOGGED';
    let inAppSavedCount = 0;
    let firstWriteError = '';

    if (supabase && supabaseSchemaReady) {
      const uuidRecipients = recipients.filter((r) => UUID_RE.test(r.uid));
      for (let i = 0; i < uuidRecipients.length; i += 200) {
        const chunk = uuidRecipients.slice(i, i + 200).map((recipient, idx) => ({
          id: `notif_${baseTs}_${i + idx}_${Math.floor(Math.random() * 1000)}`,
          user_id: recipient.uid,
          recipient_email: recipient.email.slice(0, 160),
          recipient_phone: recipient.phone,
          type: safeType.length >= 2 ? safeType : 'CAMPAIGN_ALERT',
          title: safeTitle,
          message: safeNotifMessage,
          channel,
          status: notifStatus,
          is_read: false,
          order_id: null,
        }));
        const { error: sbErr } = await supabase.from('notifications').insert(chunk);
        if (sbErr) {
          if (!firstWriteError) firstWriteError = sbErr.message;
        } else {
          inAppSavedCount += chunk.length;
        }
      }
      refreshAllStoreAndAdmin();
    } else {
      firstWriteError =
        'Supabase PostgreSQL tables are not initialized yet (in-app notifications skipped).';
    }

    if (inAppSavedCount === 0 && sentCount === 0) {
      throw new Error(
        `Campaign delivery failed: ${note || firstWriteError || 'Could not reach email server or save in-app customer alerts.'}`
      );
    }

    return {
      sentCount,
      inAppSavedCount,
      totalRecipients: recipients.length,
      emailConfigured,
      note: note || (inAppSavedCount < recipients.length && firstWriteError ? firstWriteError : undefined),
    };
  }

  // --- Send Password Reset Email (Super Admin Action) ---
  const handleAdminResetPassword = async (targetEmail: string, targetName: string) => {
    if (!isSuperAdmin || !targetEmail) return;
    setResettingEmail(targetEmail);
    setErrorMsg('');
    try {
      await resetPassword(targetEmail);
      await writeAuditLog({
        action: 'ADMIN_SEND_PASSWORD_RESET',
        targetType: 'user',
        targetId: targetEmail.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128),
        details: `Super Admin sent password reset email to ${targetName} (${targetEmail}).`,
      });
      showNotice(`Password reset email sent to ${targetEmail}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('operation-not-allowed') || msg.toLowerCase().includes('signups not allowed')) {
        setEmailEnableNeeded(true);
        showError('Enable Email authentication in Supabase Dashboard to send password reset links.');
      } else {
        showError(msg || 'Unable to send password reset email.');
      }
    } finally {
      setResettingEmail(null);
    }
  };

  // --- Delete User Profile, Staff Record & Auth Account (Super Admin Only, Server-Verified & Audited) ---
  const handleDeleteUser = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isSuperAdmin || !user || !deleteUserTarget || deletingUserUid) return;
    const isSelfTarget =
      deleteUserTarget.uid === user.uid ||
      (Boolean(profileId) && deleteUserTarget.uid === profileId) ||
      (Boolean(deleteUserTarget.email && user.email) &&
        deleteUserTarget.email.toLowerCase() === (user.email || '').toLowerCase());
    if (isSelfTarget) {
      setDeleteUserModalError('You cannot delete your own active Super Admin account.');
      return;
    }
    const cleanReason = deleteUserReason.trim();
    if (cleanReason.length < 3) {
      setDeleteUserModalError('Please enter a short deletion reason (minimum 3 characters).');
      return;
    }
    if (deleteUserTypedConfirm.trim() !== 'DELETE') {
      setDeleteUserModalError('Please type DELETE in all caps to confirm permanent deletion.');
      return;
    }

    setDeletingUserUid(deleteUserTarget.uid);
    setDeleteUserModalError('');
    setErrorMsg('');
    try {
      await deleteUserRecord(deleteUserTarget.uid, cleanReason);
      const removedName =
        deleteUserTarget.displayName || deleteUserTarget.email || deleteUserTarget.uid;
      const removedEmail = deleteUserTarget.email || 'no email';
      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();
      setDeleteUserTarget(null);
      setDeleteUserReason('');
      setDeleteUserTypedConfirm('');
      setDeleteUserModalError('');
      showNotice(
        `Permanently deleted ${removedName} (${removedEmail}) from profiles and sign-in authentication (audit logged).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete user record.';
      setDeleteUserModalError(msg);
      showError(msg);
    } finally {
      setDeletingUserUid(null);
    }
  };

  // --- Super Admin Toggle Customer Account Tier (Enduser <-> Installer/Dealer) ---
  const handleToggleCustomerTier = async (target: UserProfile) => {
    if (!isSuperAdmin || !user || togglingTierUid) return;
    const nextType = target.accountType === 'installer' ? 'end_user' : 'installer';
    setTogglingTierUid(target.uid);
    setErrorMsg('');
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: tierErr } = await supabase
        .from('profiles')
        .update({
          account_type: nextType,
          installer_network_joined: nextType === 'installer',
        })
        .eq('id', target.uid);
      if (tierErr) throw new Error(tierErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'UPDATE_CUSTOMER_TIER',
        targetType: 'user',
        targetId: target.uid,
        details: `Super Admin updated ${target.displayName} (${target.email}) to ${
          nextType === 'installer' ? 'Installer/Dealer' : 'Enduser'
        }.`,
      });
      showNotice(
        `${target.displayName} set to ${nextType === 'installer' ? 'Installer/Dealer' : 'Enduser'}.`
      );
    } catch (err) {
      console.error('Customer tier update error:', err);
      showError(err instanceof Error ? err.message : 'Unable to update customer account type.');
    } finally {
      setTogglingTierUid(null);
    }
  };

  // --- Happy New Month Greeting Dispatch ---
  const handleSendHappyNewMonth = async (isAuto = false) => {
    if (sendingNewMonth || !canSendCampaigns) return;
    const now = new Date();
    const monthName = now.toLocaleString('en-US', { month: 'long', year: 'numeric' });
    const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (isAuto) {
      if (storeSettings.lastNewMonthSent === monthKey) return;
      try {
        if (localStorage.getItem('offnot_last_new_month_sent_v1') === monthKey) return;
      } catch {
        // ignore storage error
      }
    }

    const bodyText =
      (settingsForm.happyNewMonthMessage || '').trim() ||
      `Happy New Month from OFFNOT ENERGY! Wishing you uninterrupted clean solar power, peace of mind, and great success throughout ${monthName}.`;

    setSendingNewMonth(true);
    if (!isAuto) setCampaignFeedback(null);
    try {
      // Broadcast FIRST so a transient error never locks out the month's greeting prematurely
      const result = await broadcastToAllCustomers({
        subject: `Happy New Month (${monthName}) from OFFNOT ENERGY!`,
        message: bodyText,
        campaignType: 'happy_new_month',
        notifType: 'HAPPY_NEW_MONTH',
      });

      const settingOverrides: Partial<StoreSetting> = {
        autoHappyNewMonth: settingsForm.autoHappyNewMonth !== false,
        happyNewMonthMessage: bodyText.slice(0, 2000),
        lastNewMonthSent: monthKey,
      };
      if (supabase && supabaseSchemaReady) {
        const sbRow = buildSupabaseStoreSettingsRow(settingOverrides, false);
        await upsertStoreSettingsSafe(sbRow);
        refreshAllStoreAndAdmin();
      }
      try {
        localStorage.setItem('offnot_last_new_month_sent_v1', monthKey);
      } catch {
        // ignore storage write error
      }
      setSettingsForm((prev) => ({
        ...prev,
        ...settingOverrides,
      }));

      await writeAuditLog({
        action: isAuto ? 'AUTO_HAPPY_NEW_MONTH_CAMPAIGN' : 'HAPPY_NEW_MONTH_CAMPAIGN',
        targetType: 'settings',
        targetId: 'storeConfig',
        details: `Sent Happy New Month (${monthKey}) to ${result.inAppSavedCount}/${result.totalRecipients} registered users (${result.sentCount} emails sent).`,
      });

      const successText =
        result.emailConfigured && result.sentCount > 0
          ? `Happy New Month sent to ${result.inAppSavedCount} customer accounts (${result.sentCount} emails delivered).`
          : `Happy New Month delivered to ${result.inAppSavedCount} customer account dashboards!${result.note ? ` (${result.note})` : ''}`;
      showNotice(successText);
      if (!isAuto) setCampaignFeedback({ kind: 'success', text: successText });
    } catch (err) {
      const errText =
        err instanceof Error ? err.message : 'Unable to send Happy New Month message.';
      if (!isAuto) {
        showError(errText);
        setCampaignFeedback({ kind: 'error', text: errText });
      }
    } finally {
      setSendingNewMonth(false);
    }
  };
  autoHappyNewMonthFnRef.current = handleSendHappyNewMonth;

  // --- Automated & Manual Due-Date / Overdue Payment Reminders ---
  const handleSendDuePaymentReminders = async (isAuto = false, singleOrder?: Order) => {
    if (sendingReminders || !user) return;
    if (!canVerifyPayments && !canSendCampaigns && !isSuperAdmin) return;

    const today = new Date();
    const todayIso = today.toISOString().split('T')[0];
    const leadDays = Math.min(30, Math.max(0, Number(storeSettings.reminderDaysBeforeDue ?? 3)));
    const cutoff = new Date(today.getTime());
    cutoff.setDate(cutoff.getDate() + leadDays);
    const cutoffIso = cutoff.toISOString().split('T')[0];

    const pool = singleOrder ? [singleOrder] : orders;
    const dueCandidates = pool
      .map((ord) => {
        if ((ord.outstandingBalanceNgn || 0) <= 0) return null;
        if (ord.approvalStatus !== 'APPROVED' && ord.approvalStatus !== 'NOT_REQUIRED') return null;
        if (
          ord.orderStatus === 'CANCELLED' ||
          ord.orderStatus === 'REJECTED' ||
          ord.orderStatus === 'REFUNDED' ||
          ord.orderStatus === 'REFUND_REQUESTED' ||
          ord.orderStatus === 'COMPLETED'
        ) {
          return null;
        }
        const nextItem = ord.schedule?.find((s) => s.status !== 'PAID');
        const dueDate = nextItem?.dueDate || ord.nextPaymentDueDate || '';
        if (!dueDate) return null;
        if (!singleOrder && dueDate > cutoffIso) return null;
        const cycleKey = `${dueDate}:${todayIso}`;
        if (!singleOrder && ord.lastReminderSentKey === cycleKey) return null;
        const dueAmount = Math.min(
          ord.outstandingBalanceNgn,
          nextItem?.amountNgn || ord.monthlyInstalmentNgn || ord.outstandingBalanceNgn
        );
        return { order: ord, dueDate, dueAmount, cycleKey, isOverdue: dueDate < todayIso };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (dueCandidates.length === 0) {
      if (!isAuto) {
        const msg =
          'No pending due or overdue instalment accounts need today’s reminder (or they were already reminded today).';
        showNotice(msg);
        setCampaignFeedback({ kind: 'success', text: msg });
      }
      return;
    }

    setSendingReminders(true);
    if (!isAuto) setCampaignFeedback(null);
    try {
      const template =
        (settingsForm.paymentReminderTemplate || '').trim() ||
        DEFAULT_STORE_SETTINGS.paymentReminderTemplate ||
        'Hello {customerName}, your next payment of {amount} for order {orderNumber} is due on {dueDate}.';

      let sentCount = 0;
      for (const item of dueCandidates) {
        const { order, dueDate, dueAmount, cycleKey, isOverdue } = item;
        const personalizedMsg = template
          .replace(/\{customerName\}/g, order.customerName || 'Valued Customer')
          .replace(/\{amount\}/g, formatNgn(dueAmount))
          .replace(/\{orderNumber\}/g, order.orderNumber)
          .replace(/\{dueDate\}/g, dueDate);

        const title = isOverdue
          ? `Overdue Payment Reminder (${order.orderNumber})`
          : `Upcoming Instalment Due ${dueDate} (${order.orderNumber})`;

        await logAndSendNotification({
          userId: order.userId,
          recipientEmail: order.customerEmail,
          recipientPhone: order.customerPhone,
          type: isOverdue ? 'PAYMENT_OVERDUE_REMINDER' : 'PAYMENT_DUE_REMINDER',
          title,
          message: personalizedMsg,
          orderId: order.id,
        });

        sentCount += 1;
      }

      if (!isAuto || sentCount > 0) {
        await writeAuditLog({
          action: isAuto ? 'AUTO_PAYMENT_REMINDERS' : 'MANUAL_PAYMENT_REMINDERS',
          targetType: 'orders',
          targetId: singleOrder ? singleOrder.id : `batch_${todayIso}`,
          details: `Sent ${sentCount} due/overdue payment reminder(s) via email & customer dashboard.`,
        });
      }

      if (!isAuto || sentCount > 0) {
        const okMsg = `Dispatched ${sentCount} professional payment reminder(s) to customers.`;
        showNotice(okMsg);
        if (!isAuto) setCampaignFeedback({ kind: 'success', text: okMsg });
      }
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Unable to send payment reminders.';
      if (!isAuto) {
        showError(errMsg);
        setCampaignFeedback({ kind: 'error', text: errMsg });
      }
    } finally {
      setSendingReminders(false);
    }
  };
  autoDueReminderFnRef.current = (isAuto = true) => handleSendDuePaymentReminders(isAuto);

  // --- New Product / Announcement Mail Broadcast ---
  const handleSendBroadcastCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingBroadcast || !canSendCampaigns) return;
    setCampaignFeedback(null);
    if (broadcastSubject.trim().length < 2 || broadcastMessage.trim().length < 2) {
      const msg = 'Please enter both an email subject and message body (minimum 2 characters).';
      showError(msg);
      setCampaignFeedback({ kind: 'error', text: msg });
      return;
    }
    setSendingBroadcast(true);
    try {
      const result = await broadcastToAllCustomers({
        subject: broadcastSubject,
        message: broadcastMessage,
        campaignType: 'new_product',
        notifType: 'NEW_PRODUCT_ANNOUNCEMENT',
      });
      await writeAuditLog({
        action: 'NEW_PRODUCT_BROADCAST',
        targetType: 'notifications',
        targetId: `broadcast_${Date.now()}`,
        details: `Broadcast "${broadcastSubject.trim()}" to ${result.inAppSavedCount}/${result.totalRecipients} users (${result.sentCount} emails sent).`,
      });
      const okMsg =
        result.emailConfigured && result.sentCount > 0
          ? `Campaign emailed to ${result.sentCount} customers and delivered to ${result.inAppSavedCount} customer account dashboards!`
          : `Campaign delivered to ${result.inAppSavedCount} customer account dashboards!${result.note ? ` (${result.note})` : ''}`;
      showNotice(okMsg);
      setCampaignFeedback({ kind: 'success', text: okMsg });
      setBroadcastSubject('');
      setBroadcastMessage('');
      setSelectedCatalogRef('');
    } catch (err) {
      const errMsg =
        err instanceof Error ? err.message : 'Unable to send customer broadcast.';
      showError(errMsg);
      setCampaignFeedback({ kind: 'error', text: errMsg });
    } finally {
      setSendingBroadcast(false);
    }
  };

  // --- Create New Staff Login (Email + Password) ---
  const handleCreateStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setEmailEnableNeeded(false);

    if (newStaffPassword.length < 8) {
      showError('Staff password must be at least 8 characters long.');
      return;
    }

    setCreatingStaff(true);
    try {
      const { uid } = await createStaffAccount({
        displayName: newStaffName,
        email: newStaffEmail,
        password: newStaffPassword,
        role: newStaffRole,
        branch: newStaffBranch,
        phone: newStaffPhone,
        canRegisterCustomers:
          newStaffRole === 'technician' ? newStaffCanRegisterCustomers : undefined,
      });

      await writeAuditLog({
        action: 'CREATE_STAFF_ACCOUNT',
        targetType: 'staff',
        targetId: uid,
        details: `Created staff login ${newStaffEmail} (${STAFF_ROLE_LABELS[newStaffRole]}, ${newStaffBranch}).`,
      });

      void loadServerStaffDirectory();
      void loadAdminSupabaseData();
      showNotice(
        `Staff login created for ${newStaffName} (${newStaffEmail}) as ${STAFF_ROLE_LABELS[newStaffRole]} · ${newStaffBranch}. They can now sign in on the Login page and will open their role dashboard automatically.`
      );
      setNewStaffName('');
      setNewStaffEmail('');
      setNewStaffPassword('');
      setNewStaffPhone('');
      setNewStaffCanRegisterCustomers(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('operation-not-allowed') || msg.toLowerCase().includes('signups not allowed')) {
        setEmailEnableNeeded(true);
        showError(
          'Email authentication must be enabled in Supabase Authentication settings before creating password-based logins.'
        );
      } else if (
        msg.includes('email-already-in-use') ||
        msg.toLowerCase().includes('already exists') ||
        msg.toLowerCase().includes('already registered')
      ) {
        showError(
          'This email is already registered. Use "Assign Role to Existing User" on the right to grant them staff access.'
        );
      } else {
        showError(msg);
      }
    } finally {
      setCreatingStaff(false);
    }
  };

  const handleLinkSuperAdminPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setEmailEnableNeeded(false);
    if (
      adminPasswordInput.length < 8 ||
      !/[A-Za-z]/.test(adminPasswordInput) ||
      !/\d/.test(adminPasswordInput)
    ) {
      showError('Password must be at least 8 characters and include both letters and numbers.');
      return;
    }
    setLinkingPwd(true);
    try {
      await linkOrUpdatePassword(adminPasswordInput);
      setAdminPasswordInput('');
      showNotice(
        `Email & Password sign-in updated for ${user.email}. You can now sign in with Email + Password.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('operation-not-allowed')) {
        setEmailEnableNeeded(true);
        showError(
          'Enable the Email provider in Supabase Authentication settings first, then save your password here.'
        );
      } else if (msg.includes('requires-recent-login')) {
        showError('Please sign out and sign back in, then set your password right away.');
      } else {
        showError(msg);
      }
    } finally {
      setLinkingPwd(false);
    }
  };

  // --- Instalment Application Approval ---
  const handleDecisionApproval = async (decision: 'APPROVED' | 'REJECTED') => {
    if (!approvalOrder || !user || decidingApproval) return;
    setApprovalError('');
    setDecidingApproval(true);
    try {
      const nextStatus = decision === 'APPROVED' ? 'AWAITING_PAYMENT' : 'REJECTED';
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: decErr } = await supabase
        .from('orders')
        .update({
          approval_status: decision,
          approval_notes: approvalNotes.trim().slice(0, 500),
          approved_by: (user.email || user.uid || 'Super Admin').slice(0, 160),
          order_status: nextStatus,
          delivery_authorized: false,
        })
        .eq('id', approvalOrder.id);
      if (decErr) throw new Error(decErr.message);
      refreshAllStoreAndAdmin();

      await writeAuditLog({
        action: decision === 'APPROVED' ? 'APPROVE_INSTALMENT' : 'REJECT_INSTALMENT',
        targetType: 'order',
        targetId: approvalOrder.id,
        details: `Order ${approvalOrder.orderNumber} marked ${decision}. Notes: ${approvalNotes || 'None'}`,
      });

      await logAndSendNotification({
        userId: approvalOrder.userId,
        recipientEmail: approvalOrder.customerEmail,
        recipientPhone: approvalOrder.customerPhone,
        type: `INSTALMENT_${decision}`,
        title:
          decision === 'APPROVED'
            ? `Instalment Plan Approved (${approvalOrder.orderNumber})`
            : `Instalment Application Update (${approvalOrder.orderNumber})`,
        message:
          decision === 'APPROVED'
            ? `Good news! Your instalment application for ${approvalOrder.packageName || approvalOrder.orderNumber} has been approved. You may now begin making payments from My Account. Delivery & installation follow 100% payment completion.`
            : `Your instalment application (${approvalOrder.orderNumber}) could not be approved at this time. Notes: ${approvalNotes || 'Please contact customer service on 07047053453.'}`,
        orderId: approvalOrder.id,
      });

      showNotice(
        decision === 'APPROVED'
          ? `Order ${approvalOrder.orderNumber} approved for instalment payments.`
          : `Order ${approvalOrder.orderNumber} declined.`
      );
      setApprovalOrder(null);
      setApprovalNotes('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update instalment application.';
      setApprovalError(msg);
      showError(msg);
      console.error('Instalment approval update error:', err);
    } finally {
      setDecidingApproval(false);
    }
  };

  // --- Apply Verified Payment to Order ---
  async function applyPaymentAmountToOrder(order: Order, addAmountNgn: number, reference: string) {
    const totalNgn = Math.round(order.totalAmountNgn || 0);
    const currentPaid = Math.round(order.amountPaidNgn || 0);
    const newPaid = Math.min(totalNgn, currentPaid + Math.round(addAmountNgn));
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
          paymentReference: item.paymentReference || reference,
        };
      }
      return item;
    });

    const nextPending = updatedSchedule?.find((s) => s.status !== 'PAID');
    const nextDueDate = fullyPaid ? '' : nextPending?.dueDate || order.nextPaymentDueDate || '';

    const nextPaymentStatus = fullyPaid
      ? 'FULLY_PAID'
      : newPaid > 0
        ? 'PARTIALLY_PAID'
        : 'UNPAID';
    const nextOrderStatus = fullyPaid
      ? order.orderStatus === 'COMPLETED' || order.orderStatus === 'SCHEDULED_FOR_INSTALLATION'
        ? order.orderStatus
        : 'FULLY_PAID_AWAITING_DELIVERY'
      : 'IN_INSTALMENT';

    assertWritableDb();
    if (!supabase) throw new Error('Database connection is not configured.');
    const { error: ordErr } = await supabase
      .from('orders')
      .update({
        amount_paid_ngn: newPaid,
        outstanding_balance_ngn: newOutstanding,
        payment_status: nextPaymentStatus,
        order_status: nextOrderStatus,
      })
      .eq('id', order.id);
    if (ordErr) throw new Error(ordErr.message);

    await supabase
      .from('instalment_plans')
      .update({
        amount_paid_ngn: newPaid,
        remaining_balance_ngn: newOutstanding,
        status: fullyPaid ? 'COMPLETED' : 'ACTIVE',
        next_due_date: nextDueDate || null,
      })
      .eq('order_id', order.id);

    if (updatedSchedule && updatedSchedule.length > 0) {
      for (const item of updatedSchedule) {
        if (item.status === 'PAID') {
          await supabase
            .from('instalment_payments')
            .update({
              status: 'PAID',
              amount_paid_ngn: item.amountNgn,
              paid_at: new Date().toISOString(),
              payment_reference: item.paymentReference || reference,
            })
            .eq('order_id', order.id)
            .eq('instalment_number', item.instalmentNumber);
        }
      }
    }
    refreshAllStoreAndAdmin();

    return { newPaid, newOutstanding, fullyPaid };
  }

  const handleVerifyBankTransfer = async (pay: PaymentRecord, approve: boolean) => {
    if (!user) return;
    const order = orders.find((o) => o.id === pay.orderId);
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          paymentId: pay.id,
          orderId: pay.orderId,
          action: approve ? 'verify' : 'reject',
          notes: approve
            ? 'Verified against official bank statement by OFFNOT ENERGY.'
            : 'Marked unverified/failed during reconciliation.',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        receiptNumber?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to update payment verification.');
      }

      if (order && approve && order.flashSaleId) {
        await claimFlashSaleSlot(order.flashSaleId, order.userId);
      }

      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();
      showNotice(
        approve
          ? `Payment ${data.receiptNumber || pay.receiptNumber} verified and order balance updated.`
          : `Payment ${pay.receiptNumber} marked as failed.`
      );
    } catch (err) {
      console.error('Bank transfer verification error:', err);
      showError(err instanceof Error ? err.message : 'Unable to update payment verification.');
    }
  };

  const handleRecordManualPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPayOrder || !user || savingManualPay) return;
    const roundedPay = Math.round(manualPayAmount);
    if (roundedPay <= 0 || roundedPay > manualPayOrder.outstandingBalanceNgn) {
      showError('Amount must be > ₦0 and <= outstanding balance.');
      return;
    }

    const ref = manualPayRef.trim().slice(0, 120) || `BR-${String(Date.now()).slice(-6)}`;
    if (ref.length < 3) {
      showError('Payment reference must be at least 3 characters.');
      return;
    }

    setSavingManualPay(true);
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          orderId: manualPayOrder.id,
          action: 'manual',
          amountNgn: roundedPay,
          method: manualPayMethod,
          reference: ref,
          notes:
            manualPayMethod === 'branch_cash'
              ? 'Recorded branch cash/POS payment'
              : 'Recorded verified bank transfer',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        receiptNumber?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to record manual payment.');
      }

      if (manualPayOrder.flashSaleId) {
        await claimFlashSaleSlot(manualPayOrder.flashSaleId, manualPayOrder.userId);
      }

      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();
      showNotice(`Recorded verified payment ${data.receiptNumber || ref}.`);
      setManualPayOrder(null);
      setManualPayRef('');
    } catch (err) {
      console.error('Manual payment entry error:', err);
      showError(err instanceof Error ? err.message : 'Unable to record manual payment.');
    } finally {
      setSavingManualPay(false);
    }
  };

  // --- Schedule Fulfilment (Pickup / Delivery / Conditional Installation) ---
  const handleScheduleDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleOrder || savingSchedule) return;
    if (scheduleOrder.outstandingBalanceNgn > 0 && !scheduleOrder.overrideApplied) {
      showError('Policy Lock: Cannot schedule fulfilment while outstanding balance > ₦0.');
      return;
    }
    const needsInstall =
      scheduleOrder.requiresInstallation !== undefined
        ? Boolean(scheduleOrder.requiresInstallation)
        : scheduleOrder.orderType === 'package_order';
    const isPickup = scheduleOrder.fulfilmentType === 'BRANCH_PICKUP';

    setSavingSchedule(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const nextStatus = needsInstall ? 'SCHEDULED_FOR_INSTALLATION' : 'FULLY_PAID_AWAITING_DELIVERY';
      const { error: ordErr } = await supabase
        .from('orders')
        .update({
          delivery_authorized: true,
          order_status: nextStatus,
          ...(deliveryDate ? { preferred_fulfilment_date: deliveryDate } : {}),
        })
        .eq('id', scheduleOrder.id);
      if (ordErr) throw new Error(ordErr.message);

      await supabase.from('delivery_records').upsert(
        {
          order_id: scheduleOrder.id,
          user_id: scheduleOrder.userId,
          recipient_name: scheduleOrder.customerName,
          recipient_phone: scheduleOrder.customerPhone,
          delivery_address: scheduleOrder.deliveryAddress,
          delivery_state: scheduleOrder.deliveryState || 'Oyo State',
          branch:
            scheduleOrder.collectionBranchName ||
            scheduleOrder.deliveryBranch ||
            'OFFNOT ENERGY — DUGBE BRANCH',
          status: 'READY_FOR_DISPATCH',
          scheduled_date: deliveryDate || null,
        },
        { onConflict: 'order_id' }
      );

      if (needsInstall) {
        if (scheduleTechnicianId && user) {
          const idToken = await user.getAccessToken();
          const assignRes = await fetch('/api/admin/installations/assign', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({
              orderId: scheduleOrder.id,
              technicianProfileId: scheduleTechnicianId,
              scheduledDate: installationDate || deliveryDate || null,
              serviceType: 'INSTALLATION',
            }),
          });
          if (!assignRes.ok) {
            const assignJson = (await assignRes.json().catch(() => ({}))) as { message?: string };
            throw new Error(assignJson.message || 'Unable to assign field technician.');
          }
        } else {
          await supabase.from('installation_bookings').upsert(
            {
              order_id: scheduleOrder.id,
              user_id: scheduleOrder.userId,
              package_id: scheduleOrder.packageId || null,
              status: 'SCHEDULED',
              scheduled_date: installationDate || null,
            },
            { onConflict: 'order_id' }
          );
        }
      }
      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();

      await writeAuditLog({
        action: needsInstall
          ? 'SCHEDULE_DELIVERY_INSTALLATION'
          : isPickup
            ? 'SCHEDULE_BRANCH_PICKUP'
            : 'SCHEDULE_HOME_DELIVERY',
        targetType: 'order',
        targetId: scheduleOrder.id,
        details: needsInstall
          ? `Scheduled delivery (${deliveryDate}) & installation (${installationDate}) for ${scheduleOrder.orderNumber}.`
          : `Scheduled ${isPickup ? 'branch collection' : 'home delivery'} (${deliveryDate}) for ${scheduleOrder.orderNumber}.`,
      });

      await logAndSendNotification({
        userId: scheduleOrder.userId,
        recipientEmail: scheduleOrder.customerEmail,
        recipientPhone: scheduleOrder.customerPhone,
        type: 'DELIVERY_SCHEDULED',
        title: needsInstall
          ? `Delivery & Installation Scheduled (${scheduleOrder.orderNumber})`
          : isPickup
            ? `Ready for Branch Collection (${scheduleOrder.orderNumber})`
            : `Delivery Scheduled (${scheduleOrder.orderNumber})`,
        message: needsInstall
          ? `Your OFFNOT ENERGY order is scheduled for delivery on ${deliveryDate} and installation on ${installationDate}.`
          : isPickup
            ? `Your OFFNOT ENERGY order is ready for collection at ${scheduleOrder.collectionBranchName || scheduleOrder.deliveryBranch || 'our branch'} on ${deliveryDate}.`
            : `Your OFFNOT ENERGY order is scheduled for delivery on ${deliveryDate}.`,
        orderId: scheduleOrder.id,
      });

      showNotice(
        needsInstall
          ? `Delivery & installation scheduled for ${scheduleOrder.orderNumber}.`
          : `${isPickup ? 'Branch pickup' : 'Delivery'} scheduled for ${scheduleOrder.orderNumber}.`
      );
      setScheduleOrder(null);
      setScheduleTechnicianId('');
    } catch (err) {
      console.error('Schedule delivery error:', err);
      showError(err instanceof Error ? err.message : 'Unable to schedule delivery.');
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleCreateStandaloneServiceJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingServiceJob) return;
    if (!serviceJobForm.technicianProfileId) {
      showError('Please select an active Technician to assign this service job.');
      return;
    }
    setSavingServiceJob(true);
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/installations/assign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(serviceJobForm),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) {
        throw new Error(json.message || 'Unable to assign service job.');
      }
      showNotice(
        `Assigned ${serviceJobForm.serviceType.toLowerCase()} job for ${serviceJobForm.customerName} to field technician.`
      );
      setShowStandaloneServiceModal(false);
      setServiceJobForm({
        customerName: '',
        customerPhone: '',
        siteAddress: '',
        branch: 'Dugbe Branch',
        serviceType: 'MAINTENANCE',
        scheduledDate: new Date().toISOString().split('T')[0],
        technicianProfileId: '',
        notes: '',
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to assign service job.');
    } finally {
      setSavingServiceJob(false);
    }
  };

  const handleMarkCompleted = async (order: Order) => {
    if (order.outstandingBalanceNgn > 0 && !order.overrideApplied) {
      showError('Cannot mark completed before full payment or Super Admin override.');
      return;
    }
    try {
      if (!user) throw new Error('Your session expired. Please sign in again.');
      const idToken = await user.getAccessToken();
      if (!idToken) throw new Error('Your session expired. Please sign in again.');
      const res = await fetch('/api/admin/orders/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ orderId: order.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        inventoryConsumed?: {
          ok?: boolean;
          skipped?: boolean;
          migrationPending?: boolean;
          itemsProcessed?: number;
        };
      };
      if (!res.ok || !json.ok) {
        throw new Error(json.message || 'Unable to mark order completed.');
      }
      refreshAllStoreAndAdmin();
      showNotice(`Order ${order.orderNumber} marked COMPLETED.`);
    } catch (err) {
      console.error('Complete order error:', err);
      showError(err instanceof Error ? err.message : 'Unable to mark order completed.');
    }
  };

  const fetchCatalogOrderImpact = async (
    targetType: 'product' | 'package',
    targetId: string
  ): Promise<{
    totalOrders: number;
    activeOrders: number;
    activeInstalmentOrders: number;
    sampleOrderNumbers: string[];
  }> => {
    try {
      const token = user ? await user.getAccessToken() : '';
      if (token) {
        const res = await fetch(
          `/api/admin/catalog-impact?type=${encodeURIComponent(targetType)}&id=${encodeURIComponent(targetId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            totalOrders?: number;
            activeOrders?: number;
            activeInstalmentOrders?: number;
            sampleOrderNumbers?: string[];
          };
          if (json.ok) {
            return {
              totalOrders: Math.max(0, Number(json.totalOrders) || 0),
              activeOrders: Math.max(0, Number(json.activeOrders) || 0),
              activeInstalmentOrders: Math.max(0, Number(json.activeInstalmentOrders) || 0),
              sampleOrderNumbers: Array.isArray(json.sampleOrderNumbers) ? json.sampleOrderNumbers : [],
            };
          }
        }
      }
    } catch {
      // Fallback to in-memory orders count if API is unreachable
    }
    const terminal = new Set(['COMPLETED', 'CANCELLED', 'REJECTED', 'REFUNDED']);
    const matching = orders.filter((o) =>
      targetType === 'package'
        ? o.packageId === targetId
        : Array.isArray(o.items) && o.items.some((it) => it.productId === targetId)
    );
    const active = matching.filter((o) => !terminal.has(String(o.orderStatus || '').toUpperCase()));
    const activeInst = active.filter(
      (o) =>
        o.paymentPlan === 'instalment' ||
        o.orderStatus === 'IN_INSTALMENT' ||
        (o.outstandingBalanceNgn || 0) > 0
    );
    return {
      totalOrders: matching.length,
      activeOrders: active.length,
      activeInstalmentOrders: activeInst.length,
      sampleOrderNumbers: active.map((o) => o.orderNumber || o.id).slice(0, 5),
    };
  };

  const requestCatalogDelete = async (
    targetType: 'product' | 'package',
    targetId: string,
    targetName: string
  ) => {
    setCatalogSafetyBusy(true);
    try {
      const impact = await fetchCatalogOrderImpact(targetType, targetId);
      setCatalogSafetyModal({
        kind: 'delete',
        targetType,
        targetId,
        targetName,
        ...impact,
      });
    } finally {
      setCatalogSafetyBusy(false);
    }
  };

  const archiveCatalogItem = async (
    targetType: 'product' | 'package',
    targetId: string,
    targetName: string
  ) => {
    setCatalogSafetyBusy(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Supabase client is not configured.');
      const table = targetType === 'product' ? 'products' : 'solar_packages';
      const { error: arcErr } = await supabase
        .from(table)
        .update({ is_published: false })
        .eq('id', targetId);
      if (arcErr) throw new Error(arcErr.message || `Unable to archive ${targetType}.`);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: targetType === 'product' ? 'ARCHIVE_PRODUCT' : 'ARCHIVE_PACKAGE',
        targetType,
        targetId,
        details: `Archived (unpublished) ${targetType} ${targetName} while preserving all order history.`,
      });
      setCatalogSafetyModal(null);
      showNotice(`Archived ${targetName} (hidden from storefront; existing orders preserved).`);
    } catch (err) {
      console.error('Archive catalog item error:', err);
      showError(err instanceof Error ? err.message : `Unable to archive ${targetType}.`);
    } finally {
      setCatalogSafetyBusy(false);
    }
  };

  const hardDeleteCatalogItem = async (
    targetType: 'product' | 'package',
    targetId: string,
    targetName: string
  ) => {
    setCatalogSafetyBusy(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Supabase client is not configured.');
      // Re-verify impact immediately before hard delete so no referenced order is ever unlinked.
      const impact = await fetchCatalogOrderImpact(targetType, targetId);
      if (impact.totalOrders > 0) {
        setCatalogSafetyModal({
          kind: 'delete',
          targetType,
          targetId,
          targetName,
          ...impact,
        });
        showError(
          `Cannot hard-delete ${targetName} because ${impact.totalOrders} order(s) reference it. Archive it instead.`
        );
        return;
      }
      // Note: Do NOT delete inventory row before products; inventory.product_id uses ON DELETE CASCADE.
      const table = targetType === 'product' ? 'products' : 'solar_packages';
      const { error: delErr } = await supabase.from(table).delete().eq('id', targetId);
      if (delErr) throw new Error(delErr.message || `Unable to delete ${targetType}.`);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: targetType === 'product' ? 'DELETE_PRODUCT' : 'DELETE_PACKAGE',
        targetType,
        targetId,
        details: `Deleted unreferenced ${targetType} ${targetName}.`,
      });
      setCatalogSafetyModal(null);
      showNotice(`Deleted ${targetName}.`);
    } catch (err) {
      console.error('Delete catalog item error:', err);
      showError(err instanceof Error ? err.message : `Unable to delete ${targetType}.`);
    } finally {
      setCatalogSafetyBusy(false);
    }
  };

  const handleSuperAdminOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideOrder || !user || savingOverride) return;
    if (!isSuperAdmin) {
      showError('Only the Super Admin can authorize delivery lock overrides.');
      return;
    }
    if (overrideReason.trim().length < 10) {
      showError('Override reason must be at least 10 characters.');
      return;
    }

    setSavingOverride(true);
    try {
      const today = new Date().toISOString().split('T')[0];
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: ovErr } = await supabase
        .from('orders')
        .update({
          override_applied: true,
          override_by: user.email || user.uid,
          override_reason: overrideReason.trim().slice(0, 500),
          delivery_authorized: true,
          order_status: 'SCHEDULED_FOR_INSTALLATION',
        })
        .eq('id', overrideOrder.id);
      if (ovErr) throw new Error(ovErr.message);

      await supabase
        .from('delivery_records')
        .update({
          status: 'READY_FOR_DISPATCH',
          scheduled_date: overrideOrder.deliveryScheduledDate || today,
        })
        .eq('order_id', overrideOrder.id);
      await supabase
        .from('installation_bookings')
        .update({
          status: 'SCHEDULED',
          scheduled_date: overrideOrder.installationScheduledDate || today,
        })
        .eq('order_id', overrideOrder.id);
      refreshAllStoreAndAdmin();

      await writeAuditLog({
        action: 'SUPER_ADMIN_DELIVERY_OVERRIDE',
        targetType: 'order',
        targetId: overrideOrder.id,
        details: `Authorized delivery lock override for ${overrideOrder.orderNumber} (Outstanding: ${formatNgn(overrideOrder.outstandingBalanceNgn)}).`,
        reason: overrideReason.trim(),
      });

      showNotice(`Super Admin Override applied & logged for ${overrideOrder.orderNumber}.`);
      setOverrideOrder(null);
      setOverrideReason('');
    } catch (err) {
      console.error('Override delivery error:', err);
      showError(err instanceof Error ? err.message : 'Unable to apply override.');
    } finally {
      setSavingOverride(false);
    }
  };

  // --- Staff Management ---
  const handleAssignStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !staffUidInput.trim()) return;
    const targetUser = usersList.find((u) => u.uid === staffUidInput.trim());
    if (!targetUser) {
      showError('Please select a valid registered user from the list.');
      return;
    }

    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/staff-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'assign_existing_user',
          email: targetUser.email,
          displayName: targetUser.displayName,
          role: staffRoleInput,
          branch: staffBranchInput,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Unable to assign staff role.');

      refreshAllStoreAndAdmin();
      void loadServerStaffDirectory();
      showNotice(
        `Assigned ${targetUser.displayName} as ${STAFF_ROLE_LABELS[staffRoleInput]} (${staffBranchInput}).`
      );
      setStaffUidInput('');
    } catch (err) {
      console.error('Assign staff error:', err);
      showError(err instanceof Error ? err.message : 'Unable to assign staff role.');
    }
  };

  const handleToggleStaffActive = async (member: StaffMember) => {
    if (!user) return;
    if (member.uid === user.uid || member.uid === profileId) {
      showError('You cannot disable your own active staff account.');
      return;
    }
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/staff-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'toggle_active',
          targetUid: member.uid,
          active: !member.active,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Unable to update staff status.');

      refreshAllStoreAndAdmin();
      void loadServerStaffDirectory();
      showNotice(`${member.displayName} is now ${!member.active ? 'Active' : 'Disabled'}.`);
    } catch (err) {
      console.error('Toggle staff error:', err);
      showError(err instanceof Error ? err.message : 'Unable to update staff status.');
    }
  };

  const handleUpdateStaffRoleBranch = async (
    member: StaffMember,
    nextRole: StaffRole,
    nextBranch: string
  ) => {
    if (!user) return;
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/staff-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'update_role_branch',
          targetUid: member.uid,
          role: nextRole,
          branch: nextBranch,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Unable to update staff role/branch.');

      refreshAllStoreAndAdmin();
      void loadServerStaffDirectory();
      showNotice(`Updated ${member.displayName}'s role & branch.`);
    } catch (err) {
      console.error('Update staff role error:', err);
      showError(err instanceof Error ? err.message : 'Unable to update staff role/branch.');
    }
  };

  const handleToggleTechnicianRegistration = async (member: StaffMember) => {
    if (!user) return;
    try {
      const idToken = await user.getAccessToken();
      const nextGrant = !member.canRegisterCustomers;
      const res = await fetch('/api/admin/staff-update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: 'toggle_registration_permission',
          targetUid: member.uid,
          canRegisterCustomers: nextGrant,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Unable to update technician permission.');
      void loadServerStaffDirectory();
      showNotice(
        `${nextGrant ? 'Granted' : 'Revoked'} customer registration access for ${member.displayName}.`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to update technician permission.');
    }
  };

  const handleSaveRolePermission = async (role: StaffRole, updated: RolePermission) => {
    if (!user) return;
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/role-permissions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          role,
          permissions: updated,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(json.message || 'Unable to save role permissions.');
      setRolePermsMap((prev) => ({ ...prev, [role]: updated }));
      void loadServerStaffDirectory();
      refreshAllStoreAndAdmin();
      showNotice(`Permissions updated for ${STAFF_ROLE_LABELS[role]}.`);
    } catch (err) {
      console.error('Save role permission error:', err);
      showError(err instanceof Error ? err.message : 'Unable to save role permissions.');
    }
  };

  // --- Super Admin Delete Order & Linked Records (Server-Verified & Audited) ---
  const handleDeleteOrder = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isSuperAdmin || !user || !deleteOrderTarget || deletingOrderId) return;
    const cleanReason = deleteOrderReason.trim();
    if (cleanReason.length < 3) {
      setDeleteOrderModalError('Please enter a short deletion reason (minimum 3 characters).');
      return;
    }
    if (deleteOrderTypedConfirm.trim() !== 'DELETE') {
      setDeleteOrderModalError('Please type DELETE in all caps to confirm permanent deletion.');
      return;
    }

    setDeletingOrderId(deleteOrderTarget.id);
    setDeleteOrderModalError('');
    setErrorMsg('');
    try {
      let idToken = await user.getAccessToken();
      if (!idToken) {
        throw new Error('Your Super Admin session expired. Please sign in again.');
      }
      let res = await fetch(`/api/admin/orders/${encodeURIComponent(deleteOrderTarget.id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ reason: cleanReason }),
      });
      if (res.status === 401) {
        const refreshed = await user.getAccessToken(true);
        if (refreshed) {
          idToken = refreshed;
          res = await fetch(`/api/admin/orders/${encodeURIComponent(deleteOrderTarget.id)}`, {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${idToken}`,
            },
            body: JSON.stringify({ reason: cleanReason }),
          });
        }
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        deletedOrderNumber?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to delete order.');
      }

      const deletedOrderNum =
        data.deletedOrderNumber || deleteOrderTarget.orderNumber || deleteOrderTarget.id;
      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();
      setDeleteOrderTarget(null);
      setDeleteOrderReason('');
      setDeleteOrderTypedConfirm('');
      setDeleteOrderModalError('');
      showNotice(
        `Permanently deleted order ${deletedOrderNum} and its linked records (audit logged).`
      );
    } catch (err) {
      console.error('Delete order error:', err);
      const msg = err instanceof Error ? err.message : 'Unable to delete order.';
      setDeleteOrderModalError(msg);
      showError(msg);
    } finally {
      setDeletingOrderId(null);
    }
  };

  // --- Resolve Customer Refund Request (FCCPC-Compliant Server Endpoint) ---
  const handleResolveRefund = async (decision: 'REFUNDED' | 'DECLINED') => {
    if (!resolvingRefund || !user || !canProcessRefunds || savingRefundDecision) return;
    const cleanNotes = refundDecisionNotes.trim().slice(0, 600);
    const cleanRef = refundDecisionRef.trim().slice(0, 120);
    if (cleanNotes.length < 3) {
      showError('Management / Accounts decision notes (minimum 3 characters) are required.');
      return;
    }
    if (decision === 'REFUNDED' && cleanRef.length < 3) {
      showError('Bank transfer / NIP refund reference (minimum 3 characters) is required when approving a refund.');
      return;
    }

    setSavingRefundDecision(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/refunds/resolve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          refundId: resolvingRefund.id,
          action: decision === 'REFUNDED' ? 'approve' : 'decline',
          adminNotes: cleanNotes,
          refundReference: cleanRef,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        refundAmountNgn?: number;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to process refund request.');
      }

      refreshAllStoreAndAdmin();
      void loadAdminSupabaseData();
      const settledAmt = data.refundAmountNgn ?? resolvingRefund.amountRequestedNgn;
      showNotice(
        decision === 'REFUNDED'
          ? `Refund of ${formatNgn(settledAmt)} marked REFUNDED for ${resolvingRefund.orderNumber}.`
          : `Refund request declined for ${resolvingRefund.orderNumber}.`
      );
      setResolvingRefund(null);
      setRefundDecisionNotes('');
      setRefundDecisionRef('');
    } catch (err) {
      console.error('Resolve refund error:', err);
      showError(err instanceof Error ? err.message : 'Unable to process refund request.');
    } finally {
      setSavingRefundDecision(false);
    }
  };

  // --- Store Launch Control Handlers ---
  const handleSaveLaunchSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canManageLaunch || savingLaunchSettings) return;
    setSavingLaunchSettings(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/launch/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          scheduledLaunchDate: launchDateInput,
          scheduledLaunchTime: launchTimeInput,
          scheduledLaunchEnabled: launchScheduleEnabled,
          launchAnnouncement: launchAnnouncementInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to save launch plan.');
      }
      refreshAllStoreAndAdmin();
      await loadLaunchOverview();
      showNotice('Launch schedule & announcement saved. Store remains gated until you manually click PUBLISH STORE.');
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to save launch settings.');
    } finally {
      setSavingLaunchSettings(false);
    }
  };

  const handlePublishStoreLive = async () => {
    if (!user || !canManageLaunch || publishingStore) return;
    setPublishingStore(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/launch/publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          announcement: launchAnnouncementInput,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        activatedCount?: number;
        emailSent?: number;
        emailQueued?: number;
        smsSent?: number;
        smsQueued?: number;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to publish store.');
      }
      setConfirmPublishModalOpen(false);
      refreshAllStoreAndAdmin();
      await loadLaunchOverview();
      showNotice(
        `OFFNOT ENERGY Store is now LIVE! Activated ${data.activatedCount || 0} waitlisted customer(s). Email: ${data.emailSent || 0} sent / ${data.emailQueued || 0} queued. SMS: ${data.smsSent || 0} sent / ${data.smsQueued || 0} queued.`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to publish store.');
    } finally {
      setPublishingStore(false);
    }
  };

  const handlePauseOrPrelaunchStore = async (targetStatus: 'PAUSED' | 'PRE-LAUNCH') => {
    if (!user || !canManageLaunch || pausingStore) return;
    setPausingStore(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/launch/pause', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ targetStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to update store status.');
      }
      refreshAllStoreAndAdmin();
      await loadLaunchOverview();
      showNotice(
        targetStatus === 'PRE-LAUNCH'
          ? 'Storefront returned to PRE-LAUNCH waitlist gate.'
          : 'Storefront set to PAUSED.'
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to change store status.');
    } finally {
      setPausingStore(false);
    }
  };

  const handleRetryLaunchNotifications = async () => {
    if (!user || !canManageLaunch || retryingLaunchJobs) return;
    setRetryingLaunchJobs(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/launch/retry-notifications', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        retriedTotal?: number;
        retriedSent?: number;
        stillPending?: number;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to retry notifications.');
      }
      await loadLaunchOverview();
      showNotice(
        `Retried ${data.retriedTotal || 0} queued notification(s): ${data.retriedSent || 0} sent, ${data.stillPending || 0} still pending gateway configuration.`
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : 'Unable to retry notifications.');
    } finally {
      setRetryingLaunchJobs(false);
    }
  };

  const handleToggleBankTransfer = async (nextEnabled: boolean) => {
    if (!user || !isSuperAdmin || togglingBankTransfer) return;
    setTogglingBankTransfer(true);
    setErrorMsg('');
    try {
      const idToken = await user.getAccessToken();
      const res = await fetch('/api/admin/payment-settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ bankTransferEnabled: nextEnabled }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        message?: string;
        bankTransferEnabled?: boolean;
      };
      if (!res.ok) {
        throw new Error(data.message || data.error || 'Unable to update Manual Bank Transfer setting.');
      }
      setSettingsForm((prev) => ({ ...prev, bankTransferEnabled: nextEnabled }));
      refreshAllStoreAndAdmin();
      showNotice(
        nextEnabled
          ? 'Manual Direct Bank Transfer fallback is now ENABLED for customer checkout alongside Paystack Titan.'
          : 'Manual Direct Bank Transfer fallback is now HIDDEN. Paystack Titan is active as the sole payment gateway.'
      );
    } catch (err) {
      showError(
        err instanceof Error ? err.message : 'Unable to toggle Manual Bank Transfer fallback.'
      );
    } finally {
      setTogglingBankTransfer(false);
    }
  };

  // --- Super-Admin-Only Website Branding (Logo, Standalone App Icon & Favicon) ---
  const persistBranding = async (
    nextLogoRaw: string,
    nextFaviconRaw: string,
    nextAppIconRaw: string,
    successMessage = 'Website logo, app icon, and favicon updated across the storefront.'
  ) => {
    if (!isSuperAdmin || savingBranding) return;
    if (nextLogoRaw.trim().startsWith('data:') && nextLogoRaw.trim().length > 295000) {
      showError('Logo image is too large to save. Please upload a smaller image or paste a URL.');
      return;
    }
    if (nextFaviconRaw.trim().startsWith('data:') && nextFaviconRaw.trim().length > 295000) {
      showError('Favicon image is too large to save. Please upload a smaller image or paste a URL.');
      return;
    }
    if (nextAppIconRaw.trim().startsWith('data:') && nextAppIconRaw.trim().length > 295000) {
      showError('App icon image is too large to save. Please upload a smaller image or paste a URL.');
      return;
    }

    const nextLogo = sanitizeAssetUrl(nextLogoRaw, DEFAULT_LOGO_URL);
    const nextFavicon = sanitizeAssetUrl(nextFaviconRaw, DEFAULT_FAVICON_URL);
    const nextAppIcon = sanitizeAssetUrl(nextAppIconRaw, DEFAULT_APP_ICON_URL);
    setSavingBranding(true);
    try {
      setBrandingLogoUrl(nextLogo);
      setBrandingFaviconUrl(nextFavicon);
      setBrandingAppIconUrl(nextAppIcon);
      setSettingsForm((prev) => ({
        ...prev,
        logoUrl: nextLogo,
        faviconUrl: nextFavicon,
        appIconUrl: nextAppIcon,
      }));
      const brandingPatch = {
        id: 'storeConfig',
        logoUrl: nextLogo,
        faviconUrl: nextFavicon,
        appIconUrl: nextAppIcon,
        updatedAt: new Date().toISOString(),
      };
      const patchSizeError = validateStoreConfigPayloadSize(brandingPatch);
      if (patchSizeError) {
        showError(patchSizeError);
        return;
      }
      assertWritableDb();
      const sbRow = buildSupabaseStoreSettingsRow(
        { logoUrl: nextLogo, faviconUrl: nextFavicon, appIconUrl: nextAppIcon },
        true
      );
      await upsertStoreSettingsSafe(sbRow);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'UPDATE_WEBSITE_BRANDING',
        targetType: 'settings',
        targetId: 'storeConfig',
        details: 'Super Admin updated website logo, standalone app icon, and/or favicon.',
      });
      showNotice(successMessage);
    } catch (err) {
      console.error('Website branding update error:', err);
      const msg =
        err instanceof Error ? err.message : 'Unable to update website branding.';
      showError(msg);
    } finally {
      setSavingBranding(false);
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistBranding(brandingLogoUrl, brandingFaviconUrl, brandingAppIconUrl);
  };

  // --- Super-Admin-Only Homepage Hero Showcase ---
  const handleSaveHeroShowcase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || savingHero) return;
    setSavingHero(true);
    try {
      const heroOverrides: Partial<StoreSetting> = {
        heroBadgeText:
          (heroForm.heroBadgeText || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroBadgeText,
        heroEyebrowText:
          (heroForm.heroEyebrowText || '').trim().slice(0, 120) ||
          DEFAULT_HERO_SHOWCASE.heroEyebrowText,
        heroTitleText:
          (heroForm.heroTitleText || '').trim().slice(0, 220) ||
          DEFAULT_HERO_SHOWCASE.heroTitleText,
        heroMainImageUrl: sanitizeAssetUrl(
          heroForm.heroMainImageUrl,
          DEFAULT_HERO_SHOWCASE.heroMainImageUrl
        ),
        heroThumbOneUrl: sanitizeAssetUrl(heroForm.heroThumbOneUrl, ''),
        heroThumbOneAlt: (heroForm.heroThumbOneAlt || '').trim().slice(0, 120),
        heroThumbTwoUrl: sanitizeAssetUrl(heroForm.heroThumbTwoUrl, ''),
        heroThumbTwoAlt: (heroForm.heroThumbTwoAlt || '').trim().slice(0, 120),
        heroMetricOneLabel:
          (heroForm.heroMetricOneLabel || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricOneLabel,
        heroMetricOneValue:
          (heroForm.heroMetricOneValue || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricOneValue,
        heroMetricTwoLabel:
          (heroForm.heroMetricTwoLabel || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricTwoLabel,
        heroMetricTwoValue:
          (heroForm.heroMetricTwoValue || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricTwoValue,
        heroMetricThreeLabel:
          (heroForm.heroMetricThreeLabel || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricThreeLabel,
        heroMetricThreeValue:
          (heroForm.heroMetricThreeValue || '').trim().slice(0, 80) ||
          DEFAULT_HERO_SHOWCASE.heroMetricThreeValue,
      };
      const heroPatch = {
        id: 'storeConfig',
        ...heroOverrides,
        updatedAt: new Date().toISOString(),
      };
      const patchSizeError = validateStoreConfigPayloadSize(heroPatch);
      if (patchSizeError) {
        showError(patchSizeError);
        return;
      }
      assertWritableDb();
      const sbRow = buildSupabaseStoreSettingsRow(heroOverrides, true);
      await upsertStoreSettingsSafe(sbRow);
      dirtyHeroEditsRef.current = false;
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'UPDATE_HERO_SHOWCASE',
        targetType: 'settings',
        targetId: 'storeConfig',
        details: `Super Admin updated Homepage Hero Showcase ("${heroOverrides.heroTitleText}").`,
      });
      showNotice('Homepage Hero Showcase updated live on the storefront.');
    } catch (err) {
      console.error('Hero showcase save error:', err);
      showError(err instanceof Error ? err.message : 'Unable to update Homepage Hero Showcase.');
    } finally {
      setSavingHero(false);
    }
  };

  // --- Super-Admin-Only Featured Sections Images ---
  const handleSaveFeaturedSection = async (
    docId: string,
    key: string,
    label: string,
    rawUrl: string
  ) => {
    if (!isSuperAdmin || savingFeaturedKey) return;
    const cleanUrl = sanitizeCatalogImageUrl(
      rawUrl,
      DEFAULT_FEATURED_SECTION_IMAGES[key] || ''
    );
    setSavingFeaturedKey(docId);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase.from('featured_sections').upsert({
        id: docId,
        key: key.slice(0, 80),
        label: label.slice(0, 80),
        image_url: cleanUrl,
      });
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'UPDATE_FEATURED_SECTION_IMAGE',
        targetType: 'featuredSections',
        targetId: docId,
        details: `Super Admin updated Featured Section image for ${key}.`,
      });
      showNotice(`Updated "${label}" section image across the storefront.`);
    } catch (err) {
      console.error('Featured section save error:', err);
      showError(err instanceof Error ? err.message : `Unable to save ${label} image.`);
    } finally {
      setSavingFeaturedKey(null);
    }
  };

  const handleSaveAllFeaturedSections = async () => {
    if (!isSuperAdmin || savingAllFeatured) return;
    setSavingAllFeatured(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const rows = DEFAULT_FEATURED_SECTIONS.map((sec) => ({
        id: sec.docId,
        key: sec.key,
        label: sec.label,
        image_url: sanitizeAssetUrl(featuredForm[sec.key] || sec.imageUrl, sec.imageUrl),
      }));
      const { error: sbErr } = await supabase.from('featured_sections').upsert(rows);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'UPDATE_ALL_FEATURED_SECTIONS',
        targetType: 'featuredSections',
        targetId: 'all_sections',
        details: `Super Admin saved all ${DEFAULT_FEATURED_SECTIONS.length} Featured Section images.`,
      });
      showNotice('All Featured Section images saved across the storefront.');
    } catch (err) {
      console.error('Save all featured sections error:', err);
      showError(err instanceof Error ? err.message : 'Unable to save Featured Section images.');
    } finally {
      setSavingAllFeatured(false);
    }
  };

  // --- Super-Admin-Only Responsive Header Slideshow Banner CRUD ---
  const handleSaveBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !editingBanner || savingBanner) return;
    const mode = editingBanner.displayMode || 'text_banner';
    const cleanImageUrl = sanitizeAssetUrl(editingBanner.imageUrl, '');
    if (mode === 'image_only' && !cleanImageUrl) {
      showError('Please upload a valid banner graphic (or paste an image URL) for Clean Image Only mode.');
      return;
    }
    const safeTitle =
      editingBanner.title.trim().slice(0, 160) ||
      (mode === 'image_only' ? 'OFFNOT ENERGY Promotional Banner' : '');
    const safeCta =
      editingBanner.ctaText.trim().slice(0, 60) || (mode === 'image_only' ? 'View' : 'Explore');
    if (!safeTitle) {
      showError('Banner headline is required.');
      return;
    }
    setSavingBanner(true);
    try {
      const sortOrderVal = Math.min(1000, Math.max(0, Math.round(Number(editingBanner.sortOrder) || 0)));
      const subtitleVal = mode === 'image_only' ? '' : (editingBanner.subtitle || '').trim().slice(0, 200);
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase.from('banners').upsert({
        id: editingBanner.id,
        title: safeTitle,
        subtitle: subtitleVal,
        cta_text: safeCta,
        cta_route: editingBanner.ctaRoute || 'packages',
        image_url: cleanImageUrl,
        theme_variant: editingBanner.themeVariant || 'emerald',
        display_mode: mode,
        sort_order: sortOrderVal,
        is_active: Boolean(editingBanner.isActive),
      });
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'SAVE_BANNER_SLIDE',
        targetType: 'banner',
        targetId: editingBanner.id,
        details: `Super Admin saved slideshow banner "${safeTitle}" (${mode}).`,
      });
      setShowBannerModal(false);
      setEditingBanner(null);
      showNotice(`Saved banner slide "${safeTitle}".`);
    } catch (err) {
      console.error('Banner save error:', err);
      showError(err instanceof Error ? err.message : 'Unable to save banner slide.');
    } finally {
      setSavingBanner(false);
    }
  };

  const handleToggleBannerActive = async (banner: BannerSlide) => {
    if (!isSuperAdmin) return;
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase
        .from('banners')
        .update({ is_active: !banner.isActive })
        .eq('id', banner.id);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      showNotice(`Banner "${banner.title}" is now ${!banner.isActive ? 'Active' : 'Paused'}.`);
    } catch (err) {
      console.error('Banner toggle error:', err);
      showError(err instanceof Error ? err.message : 'Unable to toggle banner.');
    }
  };

  const handleDeleteBanner = async (banner: BannerSlide) => {
    if (!isSuperAdmin) return;
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase.from('banners').delete().eq('id', banner.id);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'DELETE_BANNER_SLIDE',
        targetType: 'banner',
        targetId: banner.id,
        details: `Super Admin deleted slideshow banner "${banner.title}".`,
      });
      showNotice(`Deleted banner "${banner.title}".`);
    } catch (err) {
      console.error('Banner delete error:', err);
      showError(err instanceof Error ? err.message : 'Unable to delete banner.');
    }
  };

  const handleSeedDefaultBanners = async () => {
    if (!isSuperAdmin || seedingBanners) return;
    setSeedingBanners(true);
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const rows = DEFAULT_BANNER_SLIDES.map((b) => ({
        id: b.id,
        title: b.title,
        subtitle: b.subtitle || '',
        cta_text: b.ctaText,
        cta_route: b.ctaRoute,
        image_url: b.imageUrl || '',
        theme_variant: b.themeVariant || 'emerald',
        display_mode: b.displayMode || 'text_banner',
        sort_order: b.sortOrder ?? 0,
        is_active: Boolean(b.isActive),
      }));
      const { error: sbErr } = await supabase.from('banners').upsert(rows);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      showNotice(`Synced ${DEFAULT_BANNER_SLIDES.length} editable slideshow banners to PostgreSQL.`);
    } catch (err) {
      console.error('Banner seed error:', err);
      showError(err instanceof Error ? err.message : 'Unable to restore default banners.');
    } finally {
      setSeedingBanners(false);
    }
  };

  // --- Super-Admin-Only Limited-Slot Flash / Slash Sales Manager ---
  const handleSaveFlashSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSuperAdmin || !editingFlashSale || savingFlashSale) return;
    setFlashSaleError('');
    const safeTitle = editingFlashSale.title.trim().slice(0, 160);
    const safeDesc = editingFlashSale.description.trim().slice(0, 1000);
    const maxBuyers = Math.min(100, Math.max(1, Math.round(Number(editingFlashSale.maxBuyers) || 1)));
    const origPrice = Math.max(0, Math.round(Number(editingFlashSale.originalPriceNgn) || 0));
    const slashPrice = Math.max(0, Math.round(Number(editingFlashSale.flashPriceNgn) || 0));
    if (safeTitle.length < 2) {
      setFlashSaleError('Please enter a promotional title (at least 2 characters).');
      return;
    }
    if (safeDesc.length < 2) {
      setFlashSaleError('Please enter a brief promo description.');
      return;
    }
    if (!editingFlashSale.targetId) {
      setFlashSaleError('Please select a target Solar Package or Product.');
      return;
    }
    if (slashPrice <= 0 || slashPrice >= origPrice) {
      setFlashSaleError('Slashed price must be greater than ₦0 and lower than the original price.');
      return;
    }

    setSavingFlashSale(true);
    try {
      const claimedIds = Array.isArray(editingFlashSale.claimedUserIds)
        ? editingFlashSale.claimedUserIds.slice(0, 100)
        : [];
      const claimedCount = Math.min(maxBuyers, Math.max(0, Number(editingFlashSale.claimedCount) || 0));
      const isSoldOut = claimedCount >= maxBuyers;
      const computedStatus: FlashSale['status'] = isSoldOut
        ? 'SOLD_OUT'
        : editingFlashSale.isActive
          ? 'ACTIVE'
          : 'PAUSED';

      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase.from('flash_sales').upsert({
        id: editingFlashSale.id,
        title: safeTitle,
        badge_text: (editingFlashSale.badgeText || 'SLASH SALE').trim().slice(0, 60),
        description: safeDesc,
        target_type: editingFlashSale.targetType,
        target_id: editingFlashSale.targetId,
        target_name: editingFlashSale.targetName.trim().slice(0, 160),
        target_image_url: sanitizeAssetUrl(editingFlashSale.targetImageUrl, ''),
        original_price_ngn: origPrice,
        flash_price_ngn: slashPrice,
        max_buyers: maxBuyers,
        claimed_count: claimedCount,
        claimed_user_ids: claimedIds.filter((id) => UUID_RE.test(id)),
        is_active: Boolean(editingFlashSale.isActive) && !isSoldOut,
        status: computedStatus,
        ends_at: (editingFlashSale.endsAt || '').trim() || null,
        created_by: 'OFFNOT ENERGY',
      });
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();

      await writeAuditLog({
        action: 'SAVE_FLASH_SALE',
        targetType: 'flashSale',
        targetId: editingFlashSale.id,
        details: `Super Admin saved Flash Sale "${safeTitle}" for ${editingFlashSale.targetName} (${formatNgn(slashPrice)}, limit ${maxBuyers} buyers).`,
      });
      setShowFlashSaleModal(false);
      setEditingFlashSale(null);
      showNotice(`Saved Flash Sale "${safeTitle}" (${maxBuyers} buyer slots).`);
    } catch (err) {
      console.error('Flash sale save error:', err);
      const msg = err instanceof Error ? err.message : 'Unable to save flash sale.';
      setFlashSaleError(msg);
      showError(msg);
    } finally {
      setSavingFlashSale(false);
    }
  };

  const handleToggleFlashSale = async (sale: FlashSale) => {
    if (!isSuperAdmin) return;
    if (sale.claimedCount >= sale.maxBuyers && !sale.isActive) {
      showError('All buyer slots on this slash sale are already claimed. Edit buyer limit first.');
      return;
    }
    const nextActive = !sale.isActive;
    const nextStatus =
      sale.claimedCount >= sale.maxBuyers ? 'SOLD_OUT' : nextActive ? 'ACTIVE' : 'PAUSED';
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase
        .from('flash_sales')
        .update({ is_active: nextActive, status: nextStatus })
        .eq('id', sale.id);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      showNotice(`Flash Sale "${sale.title}" is now ${nextActive ? 'ACTIVE' : 'PAUSED'}.`);
    } catch (err) {
      console.error('Flash sale toggle error:', err);
      showError(err instanceof Error ? err.message : 'Unable to toggle flash sale.');
    }
  };

  const handleDeleteFlashSale = async (sale: FlashSale) => {
    if (!isSuperAdmin) return;
    try {
      assertWritableDb();
      if (!supabase) throw new Error('Database connection is not configured.');
      const { error: sbErr } = await supabase.from('flash_sales').delete().eq('id', sale.id);
      if (sbErr) throw new Error(sbErr.message);
      refreshAllStoreAndAdmin();
      await writeAuditLog({
        action: 'DELETE_FLASH_SALE',
        targetType: 'flashSale',
        targetId: sale.id,
        details: `Super Admin deleted Flash Sale "${sale.title}".`,
      });
      showNotice(`Deleted Flash Sale "${sale.title}".`);
    } catch (err) {
      console.error('Flash sale delete error:', err);
      showError(err instanceof Error ? err.message : 'Unable to delete flash sale.');
    }
  };

  // --- Store Settings Save ---
  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    try {
      const settingsPatch = buildCleanStoreSettingsPayload({}, false);
      const sizeError = validateStoreConfigPayloadSize(settingsPatch);
      if (sizeError) {
        showError(sizeError);
        return;
      }
      if (!supabase) throw new Error('Supabase database connection is not configured.');
      const schemaLive = supabaseSchemaReady || (await refreshSupabaseSchemaStatus());
      if (!schemaLive) {
        assertWritableDb();
      }
      const sbRow = buildSupabaseStoreSettingsRow({}, isSuperAdmin);
      await upsertStoreSettingsSafe(sbRow);
      dirtySettingsEditsRef.current = false;
      dirtyPricingEditsRef.current = false;
      pendingPricingToggleRef.current = false;
      const syncedPricingCfg = normalizePricingConfig(
        (settingsPatch as { instalmentPricingConfig?: InstalmentPricingConfig })
          .instalmentPricingConfig || pricingConfigForm
      );
      const syncedAllowedDurations = APPROVED_MONTHLY_DURATIONS.filter(
        (m) => syncedPricingCfg.monthlyRates[String(m)]?.active
      );
      setPricingConfigForm(syncedPricingCfg);
      setSettingsFormState((prev) => ({
        ...prev,
        instalmentPricingConfig: syncedPricingCfg,
        allowedDurations: syncedAllowedDurations,
      }));
      setPricingSyncError('');
      setPricingSyncStatus('synced');
      window.dispatchEvent(
        new CustomEvent('offnot-settings-patched', {
          detail: {
            instalmentPricingConfig: syncedPricingCfg,
            allowedDurations: syncedAllowedDurations,
            minProductInstalmentNgn: (settingsPatch as { minProductInstalmentNgn?: number })
              .minProductInstalmentNgn,
          },
        })
      );
      refreshAllStoreAndAdmin();

      await writeAuditLog({
        action: 'UPDATE_STORE_SETTINGS',
        targetType: 'settings',
        targetId: 'storeConfig',
        details:
          'Updated OFFNOT ENERGY bank details, contacts, branches, and policies.',
      });
      showNotice('Store configuration, contacts & branches saved.');
    } catch (err) {
      console.error('Store settings save error:', err);
      showError(err instanceof Error ? err.message : 'Unable to save store settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  // --- Save Pay Once + Weekly (1–52w) + Monthly (1–12m) Service Charge Rates & Immediate Sync ---
  const savePricingConfigToServer = async (
    configToSave: InstalmentPricingConfig,
    options?: { closeConfirmModal?: boolean; showToast?: boolean }
  ) => {
    if (!user || !isSuperAdmin) {
      const deniedMsg = 'Only the verified Super Admin may modify Pay Once or instalment pricing rates.';
      setPricingSyncError(deniedMsg);
      setPricingSyncStatus('error');
      showError(deniedMsg);
      return;
    }
    if (pricingSaveInFlightRef.current) {
      queuedPricingSaveRef.current = {
        config: normalizePricingConfig(configToSave),
        options,
      };
      return;
    }

    pricingSaveInFlightRef.current = true;
    const reqSeq = ++latestPricingSyncSeqRef.current;
    setSavingPricingConfig(true);
    setPricingSyncStatus('syncing');
    setPricingSyncError('');
    try {
      let idToken = await user.getAccessToken();
      if (!idToken) {
        idToken = await user.getAccessToken(true);
      }
      if (!idToken) {
        throw new Error('Your session token could not be refreshed. Please sign in again.');
      }

      const normalizedOutbound = normalizePricingConfig(configToSave);
      const bodyPayload = JSON.stringify({
        instalmentPricingConfig: normalizedOutbound,
        minProductInstalmentNgn: Math.max(0, Math.round(Number(settingsForm.minProductInstalmentNgn) || 0)),
      });

      let res = await fetch('/api/admin/pricing-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: bodyPayload,
      });

      if (res.status === 401) {
        const freshToken = await user.getAccessToken(true);
        if (freshToken && freshToken !== idToken) {
          res = await fetch('/api/admin/pricing-config', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${freshToken}`,
            },
            body: bodyPayload,
          });
        }
      }

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        message?: string;
        instalmentPricingConfig?: InstalmentPricingConfig;
        config?: InstalmentPricingConfig;
        changeSummary?: string;
      };
      if (!res.ok) {
        throw new Error(
          payload.message || payload.error || `Unable to save service charge rates (HTTP ${res.status}).`
        );
      }

      const savedRaw = payload.instalmentPricingConfig || payload.config || normalizedOutbound;
      const normalized = normalizePricingConfig(savedRaw);
      const activeMonthlyIds = APPROVED_MONTHLY_DURATIONS.filter(
        (m) => normalized.monthlyRates[String(m)]?.active
      );

      const minProdNgn = Math.max(
        0,
        Math.round(Number(settingsForm.minProductInstalmentNgn) || 0)
      );
      // Only overwrite local draft if no newer click or queued save occurred while this HTTP request was in flight
      if (reqSeq === latestPricingSyncSeqRef.current && !queuedPricingSaveRef.current) {
        pendingPricingToggleRef.current = false;
        dirtyPricingEditsRef.current = false;
        setPricingConfigForm(normalized);
        setSettingsFormState((prev) => ({
          ...prev,
          instalmentPricingConfig: normalized,
          allowedDurations: activeMonthlyIds,
          minProductInstalmentNgn: minProdNgn,
        }));
        setPricingSyncError('');
        setPricingSyncStatus('synced');

        // Immediately update StoreContext + cross-tab listeners once latest state settled
        window.dispatchEvent(
          new CustomEvent('offnot-settings-patched', {
            detail: {
              instalmentPricingConfig: normalized,
              allowedDurations: activeMonthlyIds,
              minProductInstalmentNgn: minProdNgn,
            },
          })
        );
      }

      if (options?.closeConfirmModal) {
        setConfirmPricingModalOpen(false);
      }
      if (!queuedPricingSaveRef.current) {
        refreshAllStoreAndAdmin();
        if (options?.showToast !== false) {
          showNotice(
            `Pay Once & instalment rates synced live to all user accounts (${payload.changeSummary || 'Updated'}). Existing orders remain locked to their original rates.`
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save service charge rates.';
      if (reqSeq === latestPricingSyncSeqRef.current && !queuedPricingSaveRef.current) {
        pendingPricingToggleRef.current = false;
        setPricingSyncError(msg);
        setPricingSyncStatus('error');
      }
      showError(msg);
    } finally {
      pricingSaveInFlightRef.current = false;
      const nextQueued = queuedPricingSaveRef.current;
      queuedPricingSaveRef.current = null;
      if (nextQueued) {
        void savePricingConfigToServer(nextQueued.config, nextQueued.options);
      } else if (reqSeq === latestPricingSyncSeqRef.current) {
        setSavingPricingConfig(false);
      }
    }
  };

  const applyImmediateDurationToggle = (nextConfig: InstalmentPricingConfig) => {
    if (!isSuperAdmin) return;
    const normalizedNext = normalizePricingConfig({
      ...nextConfig,
      maxApprovedMonths: MAX_MONTHLY_DURATION,
    });
    pendingPricingToggleRef.current = true;
    dirtyPricingEditsRef.current = true;
    latestPricingSyncSeqRef.current += 1;
    setPricingConfigForm(normalizedNext);
    setPricingSyncStatus('syncing');
    setPricingSyncError('');

    const activeMonthlyIds = APPROVED_MONTHLY_DURATIONS.filter(
      (m) => normalizedNext.monthlyRates[String(m)]?.active
    );
    window.dispatchEvent(
      new CustomEvent('offnot-settings-patched', {
        detail: {
          instalmentPricingConfig: normalizedNext,
          allowedDurations: activeMonthlyIds,
        },
      })
    );

    if (pricingAutoSaveTimerRef.current !== null) {
      window.clearTimeout(pricingAutoSaveTimerRef.current);
    }
    pricingAutoSaveTimerRef.current = window.setTimeout(() => {
      pricingAutoSaveTimerRef.current = null;
      void savePricingConfigToServer(normalizedNext, { showToast: true });
    }, 220);
  };

  const handleConfirmSavePricingConfig = async () => {
    if (!user) return;
    if (pricingAutoSaveTimerRef.current !== null) {
      window.clearTimeout(pricingAutoSaveTimerRef.current);
      pricingAutoSaveTimerRef.current = null;
    }
    pendingPricingToggleRef.current = true;
    dirtyPricingEditsRef.current = true;
    await savePricingConfigToServer(pricingConfigForm, {
      closeConfirmModal: true,
      showToast: true,
    });
  };

  // --- Financial CSV Export ---
  const handleExportFinancialReport = () => {
    const rows = branchScopedOrders.map((o) => ({
      OrderNumber: o.orderNumber,
      Customer: o.customerName,
      Email: o.customerEmail,
      Phone: o.customerPhone,
      Type: o.orderType,
      Plan: formatOrderPlanLabel(o),
      TotalAmountNGN: o.totalAmountNgn,
      AmountPaidNGN: o.amountPaidNgn,
      OutstandingNGN: o.outstandingBalanceNgn,
      OrderStatus: o.orderStatus,
      PaymentStatus: o.paymentStatus,
      Branch: o.deliveryBranch || '',
    }));
    downloadCsv(`offnot-energy-report-${new Date().toISOString().split('T')[0]}.csv`, rows);
  };

  const handleExportPeriodAnalyticsReport = () => {
    const rows = periodAnalytics.rows.map((r) => ({
      Period: r.label,
      Orders: r.orders,
      BilledNGN: r.billed,
      CollectedNGN: r.collected,
      OutstandingNGN: r.outstanding,
      CollectionRatePercent: r.rate,
    }));
    downloadCsv(
      `offnot-${analyticsPeriod}-analytics-${new Date().toISOString().split('T')[0]}.csv`,
      rows
    );
  };

  const activeBranches =
    storeSettings.branches && storeSettings.branches.length > 0
      ? storeSettings.branches
      : DEFAULT_BRANCHES;

  const filteredOrders =
    orderStatusFilter === 'ALL'
      ? branchScopedOrders
      : branchScopedOrders.filter((o) => o.orderStatus === orderStatusFilter);

  const roleBadgeTitle = `${STAFF_ROLE_LABELS[staffRole]}${assignedBranch ? ` · ${assignedBranch}` : ''}`;

  const navItems: {
    id: AdminTab;
    label: string;
    shortLabel: string;
    group: 'operations' | 'catalog' | 'executive';
    icon: React.ComponentType<{ className?: string }>;
    count?: number | string;
    visible: boolean;
  }[] = [
    {
      id: 'overview',
      label: 'Overview & Analytics',
      shortLabel: 'Overview',
      group: 'operations',
      icon: LayoutDashboard,
      visible: true,
    },
    {
      id: 'orders',
      label: 'Orders & Delivery',
      shortLabel: 'Orders',
      group: 'operations',
      icon: Truck,
      count: branchScopedOrders.length,
      visible: true,
    },
    {
      id: 'payments',
      label: 'Payments & Refunds',
      shortLabel: 'Payments',
      group: 'operations',
      icon: CreditCard,
      count: metrics.pendingTransfers.length + metrics.pendingRefunds.length,
      visible: canVerifyPayments || canProcessRefunds || isSuperAdmin,
    },
    {
      id: 'packages',
      label: 'Solar Packages',
      shortLabel: 'Packages',
      group: 'catalog',
      icon: Package,
      count: packages.length,
      visible: canManagePackages || isSuperAdmin,
    },
    {
      id: 'products',
      label: canProposeCatalogUpdates ? 'Products Catalog (Propose Updates)' : 'Products Catalog',
      shortLabel: 'Products',
      group: 'catalog',
      icon: ClipboardList,
      count: products.length,
      visible: canManageProducts || isSuperAdmin,
    },
    {
      id: 'product-approvals',
      label: 'Product Approvals',
      shortLabel: 'Approvals',
      group: 'catalog',
      icon: CheckCircle2,
      count: pendingProductApprovalsCount,
      visible: isManagementStaff,
    },
    {
      id: 'customers',
      label: 'Customers',
      shortLabel: 'Customers',
      group: 'catalog',
      icon: Users,
      count: customerUsersList.length,
      visible: true,
    },
    {
      id: 'registrations',
      label: 'Field Registrations & Analytics',
      shortLabel: 'Field Team',
      group: 'catalog',
      icon: UserPlus,
      visible: canRegisterCustomers || canViewRegistrationReports,
    },
    {
      id: 'campaigns',
      label: 'Mail & Campaigns',
      shortLabel: 'Campaigns',
      group: 'catalog',
      icon: Megaphone,
      visible: canSendCampaigns,
    },
    {
      id: 'flash-sales',
      label: 'Flash / Slash Sales',
      shortLabel: 'Slash Sales',
      group: 'catalog',
      icon: Zap,
      count: flashSales.filter((f) => f.isActive && f.status === 'ACTIVE').length,
      visible: isSuperAdmin,
    },
    {
      id: 'launch',
      label: 'Launch & Waitlist',
      shortLabel: 'Launch',
      group: 'executive',
      icon: Rocket,
      count: launchOverview?.pendingWaitlistCount,
      visible: canManageLaunch,
    },
    {
      id: 'inquiries',
      label: 'Inquiries & Reviews',
      shortLabel: 'Inquiries',
      group: 'executive',
      icon: MessageSquare,
      count: branchScopedInquiries.length,
      visible: true,
    },
    {
      id: 'staff',
      label: 'Staff & Logins',
      shortLabel: 'Staff',
      group: 'executive',
      icon: UserPlus,
      count: staffList.length,
      visible: canManageStaff,
    },
    {
      id: 'settings',
      label: isSuperAdmin ? 'Settings, Logo & Banners' : 'Settings & Policies',
      shortLabel: 'Settings',
      group: 'executive',
      icon: Settings,
      visible: canEditSettings || isSuperAdmin,
    },
    {
      id: 'migrations',
      label: 'Database Migrations & Backups',
      shortLabel: 'Migrations',
      group: 'executive',
      icon: Database,
      visible: isSuperAdmin,
    },
  ];

  const visibleNavItems = navItems.filter((item) => item.visible);
  const currentNavLabel =
    visibleNavItems.find((item) => item.id === tab)?.label || 'Executive Control';

  return (
    <div className="bg-slate-50/80 dark:bg-slate-950 min-h-[calc(100dvh-5rem)]">
      <div className="w-full max-w-[1760px] mx-auto px-3 sm:px-6 lg:px-8 py-6">
        <div className="lg:flex lg:items-start lg:gap-6">
          {/* Desktop Persistent Executive Sidebar */}
          <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:sticky lg:top-20 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{roleBadgeTitle}</span>
                </div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate mt-1">
                  {user.email}
                </p>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                  Branch Scope
                </label>
                <select
                  value={branchFilter}
                  disabled={
                    isBranchSalesRep && Boolean(assignedBranch) && assignedBranch !== 'Head Office'
                  }
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-bold text-slate-800 dark:text-slate-100 disabled:opacity-60"
                  aria-label="Sidebar Branch Scope"
                >
                  <option value="ALL">All Branches</option>
                  {activeBranches.map((br) => (
                    <option key={br.id} value={br.name}>
                      {br.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <nav className="p-3 space-y-4 flex-1" aria-label="Admin Dashboard Navigation">
              {(
                [
                  { key: 'operations', heading: 'Operations' },
                  { key: 'catalog', heading: 'Catalog & CRM' },
                  { key: 'executive', heading: 'Executive Controls' },
                ] as const
              ).map((group) => {
                const items = visibleNavItems.filter((item) => item.group === group.key);
                if (items.length === 0) return null;
                return (
                  <div key={group.key} className="space-y-1">
                    <p className="px-2.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      {group.heading}
                    </p>
                    {items.map((item) => {
                      const Icon = item.icon;
                      const active = tab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setTab(item.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.count !== undefined && (
                            <span
                              className={`font-mono-num text-[11px] px-1.5 py-0.5 rounded shrink-0 ${
                                active
                                  ? 'bg-white/20 text-white'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {item.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </nav>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {usingDemoCatalog && isSuperAdmin && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleSeedDemoCatalog}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 cursor-pointer"
                >
                  <Database className="w-3.5 h-3.5" />
                  {seeding ? 'Syncing Catalog...' : 'Sync Official Price List'}
                </button>
              )}
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  onNavigate('home');
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Log Out
              </button>
            </div>
          </aside>

          {/* Main Executive Viewport */}
          <main className="flex-1 min-w-0 space-y-5">
            {/* Contextual Top Header Bar */}
            <header className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {isSuperAdmin ? 'OFFNOT Admin Portal' : 'OFFNOT Staff Portal'}
                  </span>
                  <span>/</span>
                  <span className="text-slate-800 dark:text-slate-200">{currentNavLabel}</span>
                  {branchFilter !== 'ALL' && (
                    <>
                      <span>/</span>
                      <span className="text-orange-700 dark:text-orange-400">{branchFilter}</span>
                    </>
                  )}
                </div>
                <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                  {isSuperAdmin
                    ? 'Super Admin & Executive Control Dashboard'
                    : staffRole === 'ceo'
                      ? 'CEO Operations Dashboard'
                      : staffRole === 'managing_director' || staffRole === 'manager'
                        ? `${STAFF_ROLE_LABELS[staffRole]} Operations Dashboard`
                        : isBranchSalesRep
                          ? `Sales Rep Dashboard${assignedBranch ? ` (${assignedBranch})` : ''}`
                          : 'Accounts & Verification Dashboard'}
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <select
                  value={branchFilter}
                  disabled={
                    isBranchSalesRep && Boolean(assignedBranch) && assignedBranch !== 'Head Office'
                  }
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="lg:hidden px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-60"
                  aria-label="Filter by Branch"
                >
                  <option value="ALL">All Branches</option>
                  {activeBranches.map((br) => (
                    <option key={br.id} value={br.name}>
                      {br.name}
                    </option>
                  ))}
                </select>

                {usingDemoCatalog && isSuperAdmin && (
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={handleSeedDemoCatalog}
                    className="lg:hidden inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Database className="w-3.5 h-3.5" />
                    {seeding ? 'Syncing...' : 'Sync Price List'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleExportFinancialReport}
                  disabled={branchScopedOrders.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Orders CSV
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    await logout();
                    onNavigate('home');
                  }}
                  className="lg:hidden inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Log Out
                </button>
              </div>
            </header>

            {/* Mobile & Tablet Horizontal Navigation Strip */}
            <div className="lg:hidden flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-emerald-700 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.shortLabel}</span>
                    {item.count !== undefined && (
                      <span className="font-mono-num opacity-85">({item.count})</span>
                    )}
                  </button>
                );
              })}
            </div>

            {isSuperAdmin && !user.providerData.some((p) => p.providerId === 'password') && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200 flex flex-wrap items-center justify-between gap-3">
                <span>
                  <strong>Password Login Not Linked Yet:</strong> Set your Email &amp; Password
                  credential so you can sign in directly with <strong>{user.email}</strong> +
                  password on any device.
                </span>
                <button
                  type="button"
                  onClick={() => setTab('staff')}
                  className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-bold hover:bg-amber-800 cursor-pointer shrink-0"
                >
                  Set Super Admin Password →
                </button>
              </div>
            )}

            {!supabaseSchemaReady && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Database className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" />
                  <div>
                    <p className="font-bold">Supabase Auth Connected — PostgreSQL Tables Pending</p>
                    <p className="mt-0.5 text-xs">
                      Go to <strong>Settings → Database Schema Setup</strong> and run{' '}
                      <strong>Parts 1, 2, and 3</strong> in your Supabase SQL Editor to enable saving
                      settings, products, and orders.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {tab !== 'settings' && (
                    <button
                      type="button"
                      onClick={() => setTab('settings')}
                      className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-bold hover:bg-amber-800 cursor-pointer"
                    >
                      Open SQL Setup
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      const ready = await refreshSupabaseSchemaStatus();
                      if (ready) {
                        showNotice('Supabase PostgreSQL tables detected! Full database writes are now active.');
                      } else {
                        showError('Supabase tables are still not found. Please run Parts 1, 2, and 3 in Supabase SQL Editor first.');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-bold hover:bg-amber-100 cursor-pointer"
                  >
                    Re-check Supabase Tables
                  </button>
                </div>
              </div>
            )}

            {bannerMsg && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs sm:text-sm font-semibold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{bannerMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs sm:text-sm font-semibold text-red-900 dark:text-red-200 space-y-1.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
                {emailEnableNeeded && (
                  <p className="text-xs font-semibold text-red-950 dark:text-red-200 ml-6">
                    Verify in Supabase Dashboard → Authentication → Providers that Email login is
                    enabled.
                  </p>
                )}
              </div>
            )}

            {/* A. OVERVIEW */}
            {tab === 'overview' && (
              <div className="space-y-5">
                <MyReferralCodeCard />
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Total Sales Value
                    </p>
                    <p className="text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1">
                      {formatNgn(metrics.totalSales)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Total Revenue Collected
                    </p>
                    <p className="text-2xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-400 mt-1">
                      {formatNgn(metrics.totalRevenueCollected)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Outstanding Instalments
                    </p>
                    <p className="text-2xl font-extrabold font-mono-num text-amber-700 dark:text-amber-400 mt-1">
                      {formatNgn(metrics.totalOutstanding)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
                      Overdue Instalments
                    </p>
                    <p className="text-2xl font-extrabold font-mono-num text-red-700 dark:text-red-400 mt-1">
                      {metrics.overdueOrders.length}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <p className="text-xs text-slate-500 dark:text-slate-400">Total Customers</p>
                    <p className="text-xl font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                      {metrics.totalCustomers}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {branchFilter === 'ALL' ? 'Total Orders' : `${branchFilter} Orders`}
                    </p>
                    <p className="text-xl font-bold font-mono-num text-slate-900 dark:text-white mt-0.5">
                      {metrics.totalOrders}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Pending Approvals / Pay
                    </p>
                    <p className="text-xl font-bold font-mono-num text-amber-700 dark:text-amber-400 mt-0.5">
                      {metrics.pendingOrders}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Completed Installations
                    </p>
                    <p className="text-xl font-bold font-mono-num text-emerald-700 dark:text-emerald-400 mt-0.5">
                      {metrics.completedOrders}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <TrendingUp className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                        <h2 className="text-base font-bold text-slate-900 dark:text-white">
                          Sales &amp; Collection Analytics
                        </h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
                          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((period) => (
                            <button
                              key={period}
                              type="button"
                              onClick={() => setAnalyticsPeriod(period)}
                              className={`px-2.5 py-1 rounded-md text-xs font-bold capitalize transition-colors cursor-pointer ${
                                analyticsPeriod === period
                                  ? 'bg-emerald-700 text-white'
                                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {period}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={periodAnalytics.rows.length === 0}
                          onClick={handleExportPeriodAnalyticsReport}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                        >
                          <CalendarRange className="w-3.5 h-3.5" />
                          Export {analyticsPeriod} CSV
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 text-xs">
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Orders</span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {periodAnalytics.totals.orders}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Billed</span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {formatNgn(periodAnalytics.totals.billed)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">Collected</span>
                        <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          {formatNgn(periodAnalytics.totals.collected)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 dark:text-slate-400 block">
                          Collection Rate
                        </span>
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {periodAnalytics.totals.rate}%
                        </span>
                      </div>
                    </div>

                    {periodAnalytics.rows.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No active orders recorded yet for this period breakdown.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {periodAnalytics.rows.slice(0, 14).map((row) => (
                          <div key={row.key} className="space-y-1">
                            <div className="flex flex-wrap justify-between gap-2 text-xs">
                              <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                                {row.label}{' '}
                                <span className="text-slate-500 dark:text-slate-400 font-normal">
                                  ({row.orders} orders)
                                </span>
                              </span>
                              <span className="font-mono-num text-slate-700 dark:text-slate-300">
                                {formatNgn(row.collected)} / {formatNgn(row.billed)} ({row.rate}%)
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-emerald-700 rounded-full"
                                style={{ width: `${row.rate}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3.5">
                    <h2 className="text-base font-bold text-slate-900 dark:text-white border-b border-slate-100 dark:border-slate-800 pb-3">
                      Operational Alerts
                    </h2>
                    {canProcessRefunds && metrics.pendingRefunds.length > 0 && (
                      <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-950 dark:text-amber-200">
                        <p className="font-bold">
                          <span className="font-mono-num">{metrics.pendingRefunds.length}</span>{' '}
                          Customer Refund Request(s) Pending Review
                        </p>
                        <button
                          type="button"
                          onClick={() => setTab('payments')}
                          className="mt-1 underline font-semibold cursor-pointer"
                        >
                          Process Refunds in Payments &amp; Refunds →
                        </button>
                      </div>
                    )}
                    {canVerifyPayments && metrics.pendingTransfers.length > 0 && (
                      <div className="rounded-lg border border-orange-200 dark:border-orange-900 bg-orange-50 dark:bg-orange-950/40 p-3.5 text-xs text-orange-950 dark:text-orange-200">
                        <p className="font-bold">
                          <span className="font-mono-num">{metrics.pendingTransfers.length}</span>{' '}
                          Bank Transfer(s) Awaiting Verification
                        </p>
                        <button
                          type="button"
                          onClick={() => setTab('payments')}
                          className="mt-1 underline font-semibold cursor-pointer"
                        >
                          Review in Payment Management →
                        </button>
                      </div>
                    )}
                    {metrics.lowStockProducts.length > 0 && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 text-xs text-amber-950 dark:text-amber-200 space-y-1">
                        <p className="font-bold flex items-center gap-1.5">
                          <AlertTriangle className="w-4 h-4" />
                          Low Stock Alerts (
                          <span className="font-mono-num">{metrics.lowStockProducts.length}</span>)
                        </p>
                        {metrics.lowStockProducts.map((p) => (
                          <p key={p.id}>
                            {p.name}: <strong className="font-mono-num">{p.stock} left</strong>
                          </p>
                        ))}
                      </div>
                    )}
                    {metrics.overdueOrders.length > 0 && (
                      <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3.5 text-xs text-red-900 dark:text-red-200 space-y-1">
                        <p className="font-bold">
                          Overdue Instalment Accounts (
                          <span className="font-mono-num">{metrics.overdueOrders.length}</span>)
                        </p>
                        {metrics.overdueOrders.slice(0, 5).map((o) => (
                          <p key={o.id} className="font-mono-num">
                            {o.orderNumber} · {o.customerName} ({formatNgn(o.outstandingBalanceNgn)}{' '}
                            due)
                          </p>
                        ))}
                      </div>
                    )}
                    {canManageStaff && (
                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-3.5 text-xs text-emerald-950 dark:text-emerald-200">
                        <p className="font-bold">Staff Management Ready</p>
                        <p className="mt-0.5">
                          Create logins for CEO, Managing Director, Manager, and branch Sales Reps in
                          the <strong>Staff &amp; Logins</strong> tab.
                        </p>
                        <button
                          type="button"
                          onClick={() => setTab('staff')}
                          className="mt-1.5 underline font-bold cursor-pointer"
                        >
                          Manage Staff &amp; Passwords →
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

      {/* B. ORDERS & DELIVERY MANAGEMENT */}
      {tab === 'orders' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Orders, Instalments &amp; Delivery Gate
                {branchFilter !== 'ALL' ? ` · ${branchFilter}` : ''}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                New instalment plans start automatically via Paystack Titan (or Manual Bank Transfer when enabled by Super Admin). Delivery &amp; installation remain locked until 100% paid.
              </p>
            </div>
            <select
              value={orderStatusFilter}
              onChange={(e) => setOrderStatusFilter(e.target.value)}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 text-xs font-semibold"
            >
              <option value="ALL">All Statuses</option>
              <option value="AWAITING_PAYMENT">Awaiting Payment</option>
              <option value="IN_INSTALMENT">Instalment In Progress</option>
              <option value="FULLY_PAID_AWAITING_DELIVERY">Fully Paid – Awaiting Delivery</option>
              <option value="SCHEDULED_FOR_INSTALLATION">Scheduled for Installation</option>
              <option value="COMPLETED">Completed</option>
              <option value="PENDING_APPROVAL">Legacy Pending Review</option>
              <option value="REFUND_REQUESTED">Refund Requested</option>
              <option value="REFUNDED">Refunded</option>
              <option value="REJECTED">Declined / Rejected</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>

          <div className="space-y-4">
            {filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No matching orders found.
              </div>
            ) : (
              filteredOrders.map((order) => {
                const isLocked = order.outstandingBalanceNgn > 0 && !order.overrideApplied;
                const isRefundLocked =
                  order.orderStatus === 'REFUNDED' || order.orderStatus === 'REFUND_REQUESTED';
                const needsInstall =
                  order.requiresInstallation !== undefined
                    ? Boolean(order.requiresInstallation)
                    : order.orderType === 'package_order';
                const isBranchPickup = order.fulfilmentType === 'BRANCH_PICKUP';
                const orderPays = payments.filter((p) => p.orderId === order.id);
                const latestOrderPay: PaymentRecord = orderPays.find(
                  (p) => p.status === 'VERIFIED'
                ) ||
                  orderPays[0] || {
                    id: `ord_rcpt_${order.id}`,
                    receiptNumber:
                      order.primaryReceiptNumber ||
                      `RCP-${String(order.orderNumber || order.id).replace(/[^A-Z0-9]/gi, '').slice(-7)}`,
                    reference: order.orderNumber,
                    orderId: order.id,
                    orderNumber: order.orderNumber,
                    userId: order.userId,
                    customerName: order.customerName,
                    customerEmail: order.customerEmail,
                    amountNgn: order.amountPaidNgn > 0 ? order.amountPaidNgn : order.totalAmountNgn,
                    method: 'bank_transfer',
                    channel: order.amountPaidNgn > 0 ? 'Verified Payment' : 'Order Invoice',
                    status:
                      order.amountPaidNgn >= order.totalAmountNgn && order.totalAmountNgn > 0
                        ? 'VERIFIED'
                        : order.amountPaidNgn > 0
                          ? 'VERIFIED'
                          : 'PENDING_VERIFICATION',
                    verifiedBy: maskVerifierIdentity(undefined, order.amountPaidNgn > 0),
                    createdAt: order.createdAt,
                  };
                return (
                  <div
                    key={order.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num text-xs font-bold text-slate-900 dark:text-white">
                            {order.orderNumber}
                          </span>
                          {(order.collectionBranchName || order.deliveryBranch) && (
                            <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold">
                              {order.collectionBranchName || order.deliveryBranch}
                            </span>
                          )}
                          <span
                            className={`text-xs px-2 py-0.5 rounded font-semibold ${
                              isBranchPickup
                                ? 'bg-sky-50 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300'
                                : needsInstall
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isBranchPickup
                              ? 'Branch Pickup'
                              : needsInstall
                                ? 'Delivery & Installation'
                                : 'Home Delivery'}
                          </span>
                          <span className="text-xs px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                            {formatOrderPlanLabel(order)}
                          </span>
                          <span className="text-xs px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-bold">
                            {formatOrderStatusLabel(order.orderStatus)}
                          </span>
                          {order.refundStatus && order.refundStatus !== 'NONE' && (
                            <span className="text-xs px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-bold">
                              REFUND: {order.refundStatus}
                            </span>
                          )}
                          {order.overrideApplied && (
                            <span className="text-xs px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300 font-bold">
                              SUPER ADMIN OVERRIDE
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                          {order.packageName ||
                            order.items?.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Customer: {order.customerName} ({order.customerEmail} ·{' '}
                          {order.customerPhone}) ·{' '}
                          {isBranchPickup
                            ? `Pickup at ${order.collectionBranchName || order.deliveryBranch || 'OFFNOT Branch'}${
                                order.collectionBranchAddress ? ` (${order.collectionBranchAddress})` : ''
                              }`
                            : order.deliveryAddress}
                        </p>
                        {order.outstandingBalanceNgn > 0 && order.nextPaymentDueDate && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Next Payment Due:{' '}
                            <strong className="font-mono-num text-slate-700 dark:text-slate-200">
                              {order.nextPaymentDueDate}
                            </strong>
                            {order.lastReminderSentAt && (
                              <span className="ml-2 text-emerald-700 dark:text-emerald-400">
                                · Reminder sent {order.lastReminderSentAt.split('T')[0]}
                              </span>
                            )}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-4 text-right text-xs shrink-0">
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Total</span>
                          <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                            {formatNgn(order.totalAmountNgn)}
                          </span>
                          {(order.serviceChargeNgn ?? order.instalmentSurchargeNgn ?? 0) > 0 && (
                            <span className="block text-[10px] text-orange-700 dark:text-orange-400 font-mono-num">
                              (+{formatNgn(order.serviceChargeNgn ?? order.instalmentSurchargeNgn ?? 0)} ·{' '}
                              {order.approvedServiceChargePercent ?? 0}% service charge)
                            </span>
                          )}
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Paid</span>
                          <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                            {formatNgn(order.amountPaidNgn)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 dark:text-slate-400 block">Balance</span>
                          <span className="font-mono-num font-bold text-orange-700 dark:text-orange-400">
                            {formatNgn(order.outstandingBalanceNgn)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => setReceiptPayment(latestOrderPay)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Official Receipt
                      </button>

                      {order.orderStatus === 'PENDING_APPROVAL' && canApproveInstalments && (
                        <button
                          type="button"
                          onClick={() => {
                            setApprovalOrder(order);
                            setApprovalNotes('');
                            setApprovalError('');
                          }}
                          className="px-3.5 py-2 rounded-lg bg-orange-600 text-white font-bold hover:bg-orange-700 cursor-pointer"
                        >
                          Review Instalment Application
                        </button>
                      )}

                      {order.outstandingBalanceNgn > 0 &&
                        order.approvalStatus !== 'PENDING_APPROVAL' &&
                        order.approvalStatus !== 'REJECTED' &&
                        order.orderStatus !== 'CANCELLED' &&
                        !isRefundLocked &&
                        canVerifyPayments && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setManualPayOrder(order);
                                setManualPayAmount(order.outstandingBalanceNgn);
                                setManualPayRef('');
                              }}
                              className="px-3.5 py-2 rounded-lg border border-emerald-700 dark:border-emerald-600 text-emerald-800 dark:text-emerald-300 font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                            >
                              Record Branch / Verified Payment
                            </button>
                            <button
                              type="button"
                              disabled={sendingReminders}
                              onClick={() => void handleSendDuePaymentReminders(false, order)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 font-bold hover:bg-orange-100 dark:hover:bg-orange-900/50 disabled:opacity-50 cursor-pointer"
                            >
                              <BellRing className="w-3.5 h-3.5" />
                              Send Reminder
                            </button>
                          </>
                        )}

                      {canScheduleDelivery && !isRefundLocked && (
                        <button
                          type="button"
                          disabled={isLocked}
                          onClick={() => {
                            setScheduleOrder(order);
                            setDeliveryDate(
                              order.deliveryScheduledDate ||
                                order.preferredFulfilmentDate ||
                                new Date().toISOString().split('T')[0]
                            );
                            setInstallationDate(
                              order.installationScheduledDate ||
                                new Date().toISOString().split('T')[0]
                            );
                            setScheduleTechnicianId('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                          title={
                            isLocked
                              ? 'Pay-Before-Delivery Lock: Customer must pay 100% before scheduling.'
                              : needsInstall
                                ? 'Schedule delivery and installation'
                                : isBranchPickup
                                  ? 'Schedule branch collection date'
                                  : 'Schedule delivery date'
                          }
                        >
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            <Truck className="w-3.5 h-3.5" />
                          )}
                          {needsInstall
                            ? 'Schedule Delivery & Installation'
                            : isBranchPickup
                              ? 'Schedule Branch Pickup'
                              : 'Schedule Delivery'}
                        </button>
                      )}

                      {canScheduleDelivery &&
                        !isRefundLocked &&
                        order.orderStatus !== 'COMPLETED' &&
                        (order.orderStatus === 'SCHEDULED_FOR_INSTALLATION' ||
                          (!needsInstall && order.deliveryAuthorized)) && (
                          <button
                            type="button"
                            onClick={() => handleMarkCompleted(order)}
                            className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-bold hover:bg-slate-800 dark:hover:bg-slate-600 cursor-pointer"
                          >
                            {needsInstall
                              ? 'Mark Installation Completed'
                              : isBranchPickup
                                ? 'Mark Picked Up'
                                : 'Mark Delivered'}
                          </button>
                        )}

                      {isLocked &&
                        isSuperAdmin &&
                        canOverrideDeliveryLock &&
                        !isRefundLocked &&
                        order.orderStatus !== 'CANCELLED' &&
                        order.orderStatus !== 'REJECTED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideOrder(order);
                              setOverrideReason('');
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-950 dark:text-amber-200 font-bold hover:bg-amber-100 cursor-pointer"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            Super Admin Override
                          </button>
                        )}

                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteOrderTarget(order);
                            setDeleteOrderReason('');
                            setDeleteOrderTypedConfirm('');
                            setDeleteOrderModalError('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 font-bold hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Order
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* C. PAYMENTS, OVERDUE & REFUNDS MANAGEMENT */}
      {tab === 'payments' && (canVerifyPayments || canProcessRefunds || isSuperAdmin) && (
        <div className="space-y-6">
          {/* Refund Requests Section */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Customer Refund Requests ({refundRequests.length})
                </h2>
              </div>
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {metrics.pendingRefunds.length} pending review
              </span>
            </div>
            {refundRequests.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No customer refund requests submitted yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {refundRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-num font-bold text-slate-900 dark:text-white">
                          {req.orderNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-bold ${
                            req.status === 'REFUNDED'
                              ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : req.status === 'DECLINED'
                                ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                          }`}
                        >
                          {req.status}
                        </span>
                        <span className="font-mono-num font-extrabold text-emerald-700 dark:text-emerald-400">
                          {formatNgn(req.amountRequestedNgn)}
                        </span>
                      </div>
                      <p className="font-semibold text-slate-800 dark:text-slate-200">
                        {req.customerName} ({req.customerEmail} · {req.customerPhone})
                      </p>
                      <p className="text-slate-600 dark:text-slate-300">
                        Bank Payout: <strong>{req.bankName}</strong> ·{' '}
                        <span className="font-mono-num font-bold">{req.accountNumber}</span> ·{' '}
                        {req.accountName}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">Reason: {req.reason}</p>
                      {req.adminNotes && (
                        <p className="text-slate-600 dark:text-slate-300">
                          Staff Note: {req.adminNotes}
                          {req.refundReference ? ` · Ref: ${req.refundReference}` : ''}
                        </p>
                      )}
                    </div>

                    {canProcessRefunds &&
                      (req.status === 'REQUESTED' || req.status === 'APPROVED') && (
                        <button
                          type="button"
                          onClick={() => {
                            setResolvingRefund(req);
                            setRefundDecisionRef('');
                            setRefundDecisionNotes('');
                          }}
                          className="px-4 py-2 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 cursor-pointer shrink-0"
                        >
                          Process Refund
                        </button>
                      )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Payment Transactions &amp; Bank Transfer Verification
              </h2>
            </div>
            {payments.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No payments logged yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="px-5 py-3">Receipt</th>
                      <th className="px-5 py-3">Order &amp; Customer</th>
                      <th className="px-5 py-3">Method &amp; Ref</th>
                      <th className="px-5 py-3">Amount</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {payments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="px-5 py-3.5 font-mono-num font-bold text-slate-900 dark:text-white">
                          {pay.receiptNumber}
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="font-mono-num font-semibold text-slate-900 dark:text-white">
                            {pay.orderNumber}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">{pay.customerName}</div>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="uppercase font-semibold text-slate-800 dark:text-slate-200">
                            {pay.method.replace('_', ' ')}
                          </div>
                          <div className="font-mono-num text-slate-500 dark:text-slate-400">
                            {pay.reference}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-mono-num font-bold text-emerald-800 dark:text-emerald-400">
                          {formatNgn(pay.amountNgn)}
                        </td>
                        <td className="px-5 py-3.5 font-bold">
                          <span
                            className={
                              pay.status === 'VERIFIED'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : pay.status === 'PENDING_VERIFICATION'
                                  ? 'text-orange-700 dark:text-orange-400'
                                  : 'text-red-700 dark:text-red-400'
                            }
                          >
                            {pay.status}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right space-x-2">
                          {pay.status === 'PENDING_VERIFICATION' && canVerifyPayments && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleVerifyBankTransfer(pay, true)}
                                className="px-2.5 py-1 rounded bg-emerald-700 text-white font-bold cursor-pointer"
                              >
                                Verify
                              </button>
                              <button
                                type="button"
                                onClick={() => handleVerifyBankTransfer(pay, false)}
                                className="px-2.5 py-1 rounded bg-red-600 text-white font-bold cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setReceiptPayment(pay)}
                            className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                          >
                            Receipt
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* D. SOLAR PACKAGE MANAGEMENT */}
      {tab === 'packages' && (canManagePackages || isSuperAdmin) && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Solar Packages Catalog
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Recommended package photo size:{' '}
                <strong className="text-slate-700 dark:text-slate-200 font-mono-num">
                  1200 × 900 px
                </strong>{' '}
                (4:3 Landscape · min 800 × 600 px). Use <strong>Create Special Package</strong> for
                private custom customer quotes.
              </p>
            </div>
            {canManagePackages && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncingCatalog}
                  onClick={handleSyncOfficialCatalog}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 cursor-pointer"
                  title="Adds any missing default packages without touching your uploaded photos or edits"
                >
                  <Database className="w-4 h-4" />
                  {syncingCatalog ? 'Checking Packages...' : 'Restore Missing Packages'}
                </button>
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      const firstUser = customerUsersList[0];
                      setPackageModalError('');
                      setPackagePhotoUrlDraft('');
                      setPackageUploadProgress('');
                      const defaultMonthlyList = getActiveMonthlyDurations(pricingConfigForm);
                      const defaultWeeklyList = getActiveWeeklyDurations(pricingConfigForm);
                      setEditingPackage({
                        id: `special_pkg_${Date.now()}`,
                        name: '',
                        capacityKva: '',
                        inverterCapacity: '',
                        batteryCapacity: '',
                        batteryTechnology: 'Lithium Iron Phosphate (LiFePO4)',
                        panelQuantity: 4,
                        panelWattage: '550W Monocrystalline Solar Panels',
                        accessoriesIncluded:
                          'DC/AC Surge Protection Devices, Breaker Box, DC & AC Solar Cables, Mounting Rails & Connectors',
                        installationDetails:
                          'Professional site assessment, rooftop mounting, inverter/battery commissioning, and load testing after 100% full payment.',
                        warrantyInfo: 'Official OFFNOT ENERGY & Manufacturer Warranty',
                        loadCapacity: '',
                        description: '',
                        priceNgn: 0,
                        instalmentSurchargeNgn: 0,
                        monthlyMarkupPercent: 0,
                        weeklyMarkupPercent: 0,
                        allowedDurations:
                          defaultMonthlyList.length > 0
                            ? defaultMonthlyList
                            : [...APPROVED_MONTHLY_DURATIONS],
                        requiresInstallation: true,
                        instalmentConfig: {
                          allowInstalment: true,
                          allowedMonthlyDurations:
                            defaultMonthlyList.length > 0
                              ? defaultMonthlyList
                              : [...APPROVED_MONTHLY_DURATIONS],
                          allowedWeeklyDurations: defaultWeeklyList,
                        },
                        initialDepositPercent: 0,
                        adminChargePercent: 0,
                        isFeatured: false,
                        isPublished: false,
                        isSpecialCustomerPackage: true,
                        assignedUserId: firstUser?.uid || '',
                        assignedUserEmail: firstUser?.email || '',
                        assignedUserName: firstUser?.displayName || '',
                        specialNote: 'Custom solar system offer prepared specially for your account.',
                      });
                      setNotifyUsersOnPackageSave(false);
                      setNotifySpecialUser(true);
                      setShowPackageModal(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 cursor-pointer"
                  >
                    <Star className="w-4 h-4" />
                    Create Special Package
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPackageModalError('');
                    setPackagePhotoUrlDraft('');
                    setPackageUploadProgress('');
                    const defaultMonthlyList = getActiveMonthlyDurations(pricingConfigForm);
                    const defaultWeeklyList = getActiveWeeklyDurations(pricingConfigForm);
                    setEditingPackage({
                      id: `pkg_${Date.now()}`,
                      name: '',
                      capacityKva: '',
                      inverterCapacity: '',
                      batteryCapacity: '',
                      batteryTechnology: 'Lithium Iron Phosphate (LiFePO4)',
                      panelQuantity: 4,
                      panelWattage: '550W Monocrystalline Solar Panels',
                      accessoriesIncluded:
                        'DC/AC Surge Protection Devices, Breaker Box, DC & AC Solar Cables, Mounting Rails & Connectors',
                      installationDetails:
                        'Professional site assessment, rooftop mounting, inverter/battery commissioning, and load testing after 100% full payment.',
                      warrantyInfo: 'Official OFFNOT ENERGY & Manufacturer Warranty',
                      loadCapacity: '',
                      description: '',
                      priceNgn: 0,
                      instalmentSurchargeNgn: 0,
                      monthlyMarkupPercent: 0,
                      weeklyMarkupPercent: 0,
                      allowedDurations:
                        defaultMonthlyList.length > 0
                          ? defaultMonthlyList
                          : [...APPROVED_MONTHLY_DURATIONS],
                      requiresInstallation: true,
                      instalmentConfig: {
                        allowInstalment: true,
                        allowedMonthlyDurations:
                          defaultMonthlyList.length > 0
                            ? defaultMonthlyList
                            : [...APPROVED_MONTHLY_DURATIONS],
                        allowedWeeklyDurations: defaultWeeklyList,
                      },
                      initialDepositPercent: 0,
                      adminChargePercent: 0,
                      isFeatured: true,
                      isPublished: true,
                      isSpecialCustomerPackage: false,
                      assignedUserId: '',
                      assignedUserEmail: '',
                      assignedUserName: '',
                      specialNote: '',
                    });
                    setNotifyUsersOnPackageSave(false);
                    setNotifySpecialUser(false);
                    setShowPackageModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Solar Package
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[...staffSpecialPackages, ...packages].map((pkg) => (
              <div
                key={pkg.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-24 sm:w-28 aspect-[4/3] rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 overflow-hidden shrink-0 flex items-center justify-center">
                      {sanitizeCatalogImageUrl(pkg.imageUrl, '') ? (
                        <img
                          src={sanitizeCatalogImageUrl(pkg.imageUrl, '')}
                          alt={pkg.name}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <Package className="w-7 h-7 text-emerald-700/60 dark:text-emerald-400/60" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                          {pkg.capacityKva}
                        </span>
                        {(pkg.isSpecialCustomerPackage || pkg.assignedUserId) && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-orange-100 dark:bg-orange-950/70 text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-800">
                            Special Package ·{' '}
                            {pkg.assignedUserName || pkg.assignedUserEmail || pkg.assignedUserId}
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                            pkg.isPublished
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {pkg.isSpecialCustomerPackage
                            ? 'Private Offer'
                            : pkg.isPublished
                              ? 'Published'
                              : 'Unpublished'}
                        </span>
                        {pkg.isDemo && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                            Default Template
                          </span>
                        )}
                        {(pkg.instalmentSurchargeNgn || 0) > 0 && (
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-orange-50 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300 font-mono-num">
                            Instalment Fee: +{formatNgn(pkg.instalmentSurchargeNgn || 0)}
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1">
                        {pkg.name}
                      </h3>
                      <p className="text-lg font-extrabold font-mono-num text-emerald-800 dark:text-emerald-400">
                        {formatNgn(pkg.priceNgn)}
                      </p>
                      {(() => {
                        const photoCount = normalizeGalleryImageList(
                          pkg.imageUrl,
                          pkg.galleryImages
                        ).length;
                        return photoCount > 1 ? (
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                            {photoCount} photos attached
                          </p>
                        ) : null;
                      })()}
                    </div>
                  </div>

                  {canManagePackages && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPackageModalError('');
                          setPackagePhotoUrlDraft('');
                          setPackageUploadProgress('');
                          setEditingPackage({ ...pkg, isDemo: false });
                          setShowPackageModal(true);
                        }}
                        className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        aria-label="Edit Package"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {isSuperAdmin && !pkg.isDemo && (
                        <button
                          type="button"
                          disabled={catalogSafetyBusy}
                          onClick={() => void requestCatalogDelete('package', pkg.id, pkg.name)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer disabled:opacity-60"
                          aria-label="Delete or Archive Package"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Inverter: {pkg.inverterCapacity} · Battery: {pkg.batteryCapacity} (
                  {pkg.batteryTechnology}) · Panels: {pkg.panelQuantity} ({pkg.panelWattage})
                </p>
                {pkg.loadCapacity && (
                  <p className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900 rounded-lg px-3 py-2">
                    <strong>What It Can Carry:</strong> {pkg.loadCapacity}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* E. PRODUCT MANAGEMENT */}
      {tab === 'products' && (canManageProducts || isSuperAdmin) && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Individual Solar Products
              </h2>
              {canProposeCatalogUpdates && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sales Rep View: Inspect product specs and prices, or submit update proposals for Management approval.
                </p>
              )}
            </div>
            {canEditCatalogDirectly && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncingCatalog}
                  onClick={handleSyncOfficialCatalog}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 cursor-pointer"
                  title="Adds any missing default products without touching your uploaded photos or edits"
                >
                  <Database className="w-4 h-4" />
                  {syncingCatalog ? 'Checking Catalog...' : 'Restore Missing Catalog Items'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProductModalError('');
                    setProductProposalReason('');
                    setProductPhotoUrlDraft('');
                    setProductUploadProgress('');
                    const defaultMonthlyList = getActiveMonthlyDurations(pricingConfigForm);
                    const defaultWeeklyList = getActiveWeeklyDurations(pricingConfigForm);
                    setEditingProduct({
                      id: `prod_${Date.now()}`,
                      name: '',
                      model: '',
                      category: 'Hybrid Inverters',
                      description: '',
                      specs: '',
                      priceNgn: 0,
                      installerPriceNgn: 0,
                      stock: 10,
                      lowStockThreshold: 3,
                      warranty: '12 Months Manufacturer Warranty',
                      allowInstalment: true,
                      requiresInstallation: false,
                      instalmentConfig: {
                        allowInstalment: true,
                        allowedMonthlyDurations:
                          defaultMonthlyList.length > 0
                            ? defaultMonthlyList
                            : [...APPROVED_MONTHLY_DURATIONS],
                        allowedWeeklyDurations: defaultWeeklyList,
                      },
                      isBestSeller: false,
                      isPublished: true,
                    });
                    setNotifyUsersOnProductSave(false);
                    setShowProductModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add Product
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-5 py-3">Product &amp; Model</th>
                  <th className="px-5 py-3">Category</th>
                  <th className="px-5 py-3">End-User / Installer Price</th>
                  <th className="px-5 py-3">Stock</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {products.map((prod) => (
                  <tr key={prod.id}>
                    <td className="px-5 py-3">
                      <p className="font-bold text-slate-900 dark:text-white">{prod.name}</p>
                      <p className="text-slate-500 dark:text-slate-400 font-mono-num">{prod.model}</p>
                      {(() => {
                        const photoCount = normalizeGalleryImageList(
                          prod.imageUrl,
                          prod.galleryImages
                        ).length;
                        return photoCount > 0 ? (
                          <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {photoCount} {photoCount === 1 ? 'photo' : 'photos'}
                          </p>
                        ) : null;
                      })()}
                    </td>
                    <td className="px-5 py-3 text-slate-700 dark:text-slate-300">{prod.category}</td>
                    <td className="px-5 py-3 font-mono-num">
                      <div className="font-bold text-emerald-800 dark:text-emerald-400">
                        {prod.priceNgn > 0 ? formatNgn(prod.priceNgn) : 'Configure Price'}
                      </div>
                      {typeof prod.installerPriceNgn === 'number' && prod.installerPriceNgn > 0 && (
                        <div className="text-[11px] text-orange-700 dark:text-orange-400 font-semibold">
                          Installer: {formatNgn(prod.installerPriceNgn)}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3 font-mono-num">
                      <span
                        className={
                          prod.stock <= (prod.lowStockThreshold ?? 3)
                            ? 'text-red-700 dark:text-red-400 font-bold'
                            : 'text-slate-900 dark:text-slate-100'
                        }
                      >
                        {prod.stock}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`font-bold ${
                          prod.isPublished
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {prod.isPublished ? 'Published' : 'Hidden'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right space-x-2">
                      {(canEditCatalogDirectly || canProposeCatalogUpdates) && (
                        <button
                          type="button"
                          onClick={() => {
                            setProductModalError('');
                            setProductProposalReason('');
                            setProductPhotoUrlDraft('');
                            setProductUploadProgress('');
                            setEditingProduct({
                              ...prod,
                              installerPriceNgn: prod.installerPriceNgn ?? prod.priceNgn,
                              isDemo: false,
                            });
                            setShowProductModal(true);
                          }}
                          className={`px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                            canProposeCatalogUpdates
                              ? 'border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300'
                              : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {canProposeCatalogUpdates ? 'Propose Update' : 'Edit'}
                        </button>
                      )}
                      {canEditCatalogDirectly && !prod.isDemo && (
                        <button
                          type="button"
                          disabled={catalogSafetyBusy}
                          onClick={() => void requestCatalogDelete('product', prod.id, prod.name)}
                          className="px-2.5 py-1 rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 font-semibold cursor-pointer disabled:opacity-60"
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {canProposeCatalogUpdates && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    My Product Change Requests
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Track review status and management decisions on your submitted price or product proposals.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={loadingProductChangeRequests}
                  onClick={() => void loadProductChangeRequests()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingProductChangeRequests ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
              {productChangeRequests.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                  You have not submitted any product change requests yet.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-4 py-2.5">Product</th>
                        <th className="px-4 py-2.5">Proposed Fields</th>
                        <th className="px-4 py-2.5">Reason</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5">Review Feedback</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {productChangeRequests.map((reqItem) => (
                        <tr key={reqItem.id}>
                          <td className="px-4 py-2.5 font-bold text-slate-900 dark:text-white">
                            {reqItem.productName}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                            {(reqItem.diffs || []).map((d) => d.label).join(', ')}
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300 max-w-xs">
                            {reqItem.reason}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                reqItem.status === 'APPROVED'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                                  : reqItem.status === 'REJECTED'
                                    ? 'bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300'
                                    : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {reqItem.status}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                            {reqItem.status === 'REJECTED'
                              ? reqItem.rejectionReason || 'Declined by management'
                              : reqItem.status === 'APPROVED'
                                ? `Approved by ${reqItem.reviewedByName || 'Management'}`
                                : 'Awaiting management review'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* E2. PRODUCT APPROVALS (MANAGEMENT ONLY) */}
      {tab === 'product-approvals' && isManagementStaff && (
        <ProductApprovalsPanel
          onPendingCountChange={setPendingProductApprovalsCount}
          onApprovedProductChange={() => {
            refreshAllStoreAndAdmin();
          }}
        />
      )}

      {/* F. CUSTOMERS */}
      {tab === 'customers' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Registered Customer Accounts
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isSuperAdmin
                    ? 'Super Admin can send password reset emails or delete customer database records. Official @offnotenergy.com staff accounts are managed in the Staff Directory.'
                    : 'View registered customer profiles and order history. Official @offnotenergy.com staff accounts are managed separately.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={customerUsersList.length === 0}
                  onClick={() => {
                    const rows = customerUsersList.map((u) => {
                      const uOrders = branchScopedOrders.filter((o) => o.userId === u.uid);
                      const spent = uOrders.reduce((s, o) => s + (o.amountPaidNgn || 0), 0);
                      return {
                        Name: u.displayName || 'Customer',
                        Email: u.email || '',
                        WhatsAppNumber: u.phone || '',
                        AccountTier: u.accountType === 'installer' ? 'Installer/Dealer' : 'Enduser',
                        InstallerNetworkJoined: u.installerNetworkJoined ? 'Yes' : 'No',
                        Address: u.defaultAddress || '',
                        City: u.defaultCity || '',
                        State: u.defaultState || '',
                        TotalOrders: uOrders.length,
                        TotalSpentNGN: spent,
                      };
                    });
                    downloadCsv(
                      `offnot-users-list-${new Date().toISOString().split('T')[0]}.csv`,
                      rows
                    );
                    showNotice(`Downloaded list of ${rows.length} registered customers.`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Users List
                </button>
                <button
                  type="button"
                  disabled={customerUsersList.length === 0}
                  onClick={() => {
                    const seen = new Set<string>();
                    const phoneRows: { Name: string; WhatsAppNumber: string; Email: string; Tier: string }[] = [];
                    for (const u of customerUsersList) {
                      const rawPhone = (u.phone || '').trim();
                      if (!rawPhone) continue;
                      const normalized = rawPhone.replace(/\s+/g, '');
                      if (seen.has(normalized)) continue;
                      seen.add(normalized);
                      phoneRows.push({
                        Name: u.displayName || 'Customer',
                        WhatsAppNumber: rawPhone,
                        Email: u.email || '',
                        Tier: u.accountType === 'installer' ? 'Installer/Dealer' : 'Enduser',
                      });
                    }
                    if (phoneRows.length === 0) {
                      showError('No saved phone or WhatsApp numbers found yet.');
                      return;
                    }
                    downloadCsv(
                      `offnot-user-numbers-${new Date().toISOString().split('T')[0]}.csv`,
                      phoneRows
                    );
                    showNotice(`Downloaded ${phoneRows.length} unique customer phone numbers.`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 text-xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Numbers (CSV)
                </button>
                <button
                  type="button"
                  disabled={customerUsersList.length === 0}
                  onClick={() => {
                    const seen = new Set<string>();
                    const lines: string[] = [];
                    for (const u of customerUsersList) {
                      const rawPhone = (u.phone || '').trim();
                      if (!rawPhone) continue;
                      const clean = rawPhone.replace(/[^\d+]/g, '');
                      if (!clean || seen.has(clean)) continue;
                      seen.add(clean);
                      lines.push(`${clean} - ${u.displayName || 'Customer'}`);
                    }
                    if (lines.length === 0) {
                      showError('No saved phone or WhatsApp numbers found yet.');
                      return;
                    }
                    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `offnot-user-numbers-${new Date().toISOString().split('T')[0]}.txt`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                    showNotice(`Downloaded ${lines.length} phone numbers (.txt).`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Numbers (.txt)
                </button>
                {canSendCampaigns && (
                  <button
                    type="button"
                    onClick={() => setTab('campaigns')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Mail All Customers
                  </button>
                )}
                {canRegisterCustomers && (
                  <button
                    type="button"
                    onClick={() => setTab('registrations')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Register Customer
                  </button>
                )}
              </div>
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-5 py-3">Customer &amp; Tier</th>
                  <th className="px-5 py-3">Email &amp; WhatsApp Follow-Up</th>
                  <th className="px-5 py-3">Location</th>
                  <th className="px-5 py-3">Orders</th>
                  <th className="px-5 py-3">Total Spent</th>
                  {isSuperAdmin && <th className="px-5 py-3 text-right">Super Admin Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {customerUsersList.map((u) => {
                  const uOrders = branchScopedOrders.filter((o) => o.userId === u.uid);
                  const spent = uOrders.reduce((s, o) => s + (o.amountPaidNgn || 0), 0);
                  const isSelf =
                    u.uid === user.uid ||
                    (Boolean(profileId) && u.uid === profileId) ||
                    (Boolean(u.email && user.email) &&
                      u.email.toLowerCase() === (user.email || '').toLowerCase());
                  const isInstAccount = u.accountType === 'installer';
                  const waLink = formatCustomerWhatsAppLink(
                    u.phone || '',
                    `Hello ${u.displayName || 'Customer'}, this is OFFNOT ENERGY following up regarding your solar account.`
                  );
                  return (
                    <tr key={u.uid}>
                      <td className="px-5 py-3">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {u.displayName}
                          {isSelf && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                              Super Admin
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              isInstAccount
                                ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-800 dark:text-orange-300 border border-orange-200 dark:border-orange-800'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isInstAccount ? 'Installer/Dealer' : 'Enduser'}
                          </span>
                          {isInstAccount && u.installerNetworkJoined && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                              Network Joined
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3 space-y-1 text-slate-800 dark:text-slate-200">
                        <div>{u.email || <span className="text-slate-400 italic">Phone-only customer</span>}</div>
                        <div className="text-slate-600 dark:text-slate-400 font-mono-num">
                          {u.phone || 'No WhatsApp saved'}
                        </div>
                        {waLink && (
                          <a
                            href={waLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                          >
                            <MessageCircle className="w-3 h-3" />
                            Follow up on WhatsApp
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                        {[u.defaultCity, u.defaultState].filter(Boolean).join(', ') || 'Nigeria'}
                      </td>
                      <td className="px-5 py-3 font-mono-num font-bold text-slate-900 dark:text-white">
                        {uOrders.length}
                      </td>
                      <td className="px-5 py-3 font-mono-num font-bold text-emerald-800 dark:text-emerald-400">
                        {formatNgn(spent)}
                      </td>
                      {isSuperAdmin && (
                        <td className="px-5 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPackageModalError('');
                                setEditingPackage({
                                  id: `special_pkg_${Date.now()}`,
                                  name: '',
                                  capacityKva: '',
                                  inverterCapacity: '',
                                  batteryCapacity: '',
                                  batteryTechnology: 'Lithium Iron Phosphate (LiFePO4)',
                                  panelQuantity: 4,
                                  panelWattage: '550W Monocrystalline Solar Panels',
                                  accessoriesIncluded:
                                    'DC/AC Surge Protection Devices, Breaker Box, DC & AC Solar Cables, Mounting Rails & Connectors',
                                  installationDetails:
                                    'Professional site assessment, rooftop mounting, inverter/battery commissioning, and load testing after 100% full payment.',
                                  warrantyInfo: 'Official OFFNOT ENERGY & Manufacturer Warranty',
                                  loadCapacity: '',
                                  description: '',
                                  priceNgn: 0,
                                  instalmentSurchargeNgn: 0,
                                  monthlyMarkupPercent: 0,
                                  weeklyMarkupPercent: 0,
                                  allowedDurations: [...APPROVED_MONTHLY_DURATIONS],
                                  requiresInstallation: true,
                                  initialDepositPercent: 0,
                                  adminChargePercent: 0,
                                  isFeatured: false,
                                  isPublished: false,
                                  isSpecialCustomerPackage: true,
                                  assignedUserId: u.uid,
                                  assignedUserEmail: u.email,
                                  assignedUserName: u.displayName || '',
                                  specialNote: `Custom solar package prepared specially for ${u.displayName || u.email}.`,
                                });
                                setNotifyUsersOnPackageSave(false);
                                setNotifySpecialUser(true);
                                setShowPackageModal(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-orange-300 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 font-semibold hover:bg-orange-100 dark:hover:bg-orange-950/60 cursor-pointer"
                              title="Create a private special solar package exclusively for this customer"
                            >
                              <Star className="w-3.5 h-3.5" />
                              Special Package
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                disabled={togglingTierUid === u.uid}
                                onClick={() => void handleToggleCustomerTier(u)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                                title="Switch between Enduser and Installer/Dealer"
                              >
                                {togglingTierUid === u.uid
                                  ? 'Updating...'
                                  : isInstAccount
                                    ? 'Set Enduser'
                                    : 'Set Installer/Dealer'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={!u.email || resettingEmail === u.email}
                              onClick={() =>
                                void handleAdminResetPassword(u.email, u.displayName)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                              title="Send password reset email"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              {resettingEmail === u.email ? 'Sending...' : 'Reset Password'}
                            </button>

                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => {
                                if (isSelf) return;
                                setDeleteUserTarget(u);
                                setDeleteUserReason('');
                                setDeleteUserTypedConfirm('');
                                setDeleteUserModalError('');
                              }}
                              title={
                                isSelf
                                  ? 'You cannot delete your own active Super Admin account'
                                  : 'Permanently delete this user account (Super Admin only)'
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete Account
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {isSuperAdmin && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <strong className="text-slate-700 dark:text-slate-200">Delete Account</strong>{' '}
              permanently removes the user from both the database profile and Supabase
              Authentication sign-in after writing an immutable audit log entry. Accounts with
              recorded orders cannot be deleted until any pre-launch test orders are removed from
              the Orders tab first.
            </p>
          )}
        </div>
      )}

      {/* F2. CUSTOMER MAIL & CAMPAIGNS (HAPPY NEW MONTH + NEW PRODUCT BROADCAST) */}
      {tab === 'campaigns' && canSendCampaigns && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-semibold">
              <Mail className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span>
                Registered Customers: <strong className="font-mono-num">{customerUsersList.length}</strong>
              </span>
            </div>
            <span
              className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                gatewayConfig?.emailConfigured
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
              }`}
            >
              {gatewayConfig?.emailConfigured
                ? 'Email (Resend) + In-App Account Delivery Active'
                : 'In-App Account Alerts Active · Configure RESEND_API_KEY for Email'}
            </span>
          </div>

          {campaignFeedback && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center gap-2 ${
                campaignFeedback.kind === 'success'
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                  : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
              }`}
            >
              {campaignFeedback.kind === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{campaignFeedback.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Happy New Month Automatic & Manual Greeting */}
            <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      Happy New Month Customer Greeting
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Automatically emails &amp; notifies all registered users at the start of every
                      new month, or send manually anytime.
                    </p>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-[11px] font-bold shrink-0">
                  {storeSettings.lastNewMonthSent
                    ? `Last sent: ${storeSettings.lastNewMonthSent}`
                    : 'Not sent yet'}
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settingsForm.autoHappyNewMonth !== false}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, autoHappyNewMonth: e.target.checked })
                  }
                  className="w-4 h-4 accent-emerald-700"
                />
                Auto-send Happy New Month greeting automatically each new month
              </label>

              <div className="text-xs space-y-1">
                <label className="block font-semibold text-slate-700 dark:text-slate-300">
                  Monthly Greeting Message
                </label>
                <textarea
                  rows={5}
                  maxLength={2000}
                  value={settingsForm.happyNewMonthMessage || ''}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, happyNewMonthMessage: e.target.value })
                  }
                  placeholder="Write your Happy New Month message to all OFFNOT ENERGY customers..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={async () => {
                    if (savingSettings) return;
                    setSavingSettings(true);
                    setCampaignFeedback(null);
                    try {
                      assertWritableDb();
                      const nextTemplate = (settingsForm.happyNewMonthMessage || '')
                        .trim()
                        .slice(0, 2000);
                      const lastSent = (settingsForm.lastNewMonthSent || '').trim().slice(0, 20);
                      const sbRow = buildSupabaseStoreSettingsRow(
                        {
                          autoHappyNewMonth: settingsForm.autoHappyNewMonth !== false,
                          happyNewMonthMessage: nextTemplate,
                          lastNewMonthSent: lastSent,
                        },
                        isSuperAdmin
                      );
                      await upsertStoreSettingsSafe(sbRow);
                      refreshAllStoreAndAdmin();
                      const savedMsg = 'Happy New Month template & auto-send setting saved.';
                      showNotice(savedMsg);
                      setCampaignFeedback({ kind: 'success', text: savedMsg });
                    } catch (err) {
                      console.error('Monthly template save error:', err);
                      const errText = err instanceof Error ? err.message : 'Unable to save template.';
                      showError(errText);
                      setCampaignFeedback({ kind: 'error', text: errText });
                    } finally {
                      setSavingSettings(false);
                    }
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                >
                  {savingSettings ? 'Saving...' : 'Save Template'}
                </button>

                <button
                  type="button"
                  disabled={sendingNewMonth}
                  onClick={() => void handleSendHappyNewMonth(false)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {sendingNewMonth
                    ? 'Sending Greeting...'
                    : `Send Happy New Month Now (${customerUsersList.length})`}
                </button>
              </div>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Automated Due &amp; Overdue Payment Reminders
                    </h3>
                  </div>
                  <span className="text-[11px] font-bold text-orange-700 dark:text-orange-400">
                    {metrics.overdueOrders.length} Overdue
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Automatically reminds customers with upcoming instalments (within{' '}
                  {storeSettings.reminderDaysBeforeDue ?? 3} days) or overdue payments via Email &amp;
                  My Account. Configure message text in Settings.
                </p>
                <button
                  type="button"
                  disabled={sendingReminders}
                  onClick={() => void handleSendDuePaymentReminders(false)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                >
                  <BellRing className="w-3.5 h-3.5" />
                  {sendingReminders ? 'Sending Reminders...' : 'Send Due & Overdue Reminders Now'}
                </button>
              </div>
            </div>

            {/* New Product & Package Announcement Broadcast */}
            <form
              onSubmit={handleSendBroadcastCampaign}
              className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-orange-600 dark:text-orange-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    New Product &amp; Package Mail Broadcast
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Notify all {customerUsersList.length} registered customers by email and in-app alert whenever
                    new solar products or packages arrive.
                  </p>
                </div>
              </div>

              <div className="text-xs">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Quick Pre-Fill from Catalog (Optional)
                </label>
                <select
                  value={selectedCatalogRef}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedCatalogRef(val);
                    if (!val) return;
                    if (val.startsWith('prod:')) {
                      const p = products.find((item) => item.id === val.slice(5));
                      if (p) {
                        setBroadcastSubject(`New Solar Product Available: ${p.name}`);
                        setBroadcastMessage(
                          `Great news! We just added ${p.name} (${p.model}) under ${p.category} at OFFNOT ENERGY.\n\nPrice: ${
                            p.priceNgn > 0 ? formatNgn(p.priceNgn) : 'Contact Branch for Current Price'
                          }\nKey Specs: ${p.specs}\n\n${p.description}\n\nOrder online anytime or visit any of our branches.`
                        );
                      }
                    } else if (val.startsWith('pkg:')) {
                      const pkg = packages.find((item) => item.id === val.slice(4));
                      if (pkg) {
                        setBroadcastSubject(`New Solar Package Launch: ${pkg.name} (${pkg.capacityKva})`);
                        setBroadcastMessage(
                          `Introducing our ${pkg.name} (${pkg.capacityKva}) complete solar energy package at OFFNOT ENERGY!\n\nFull Price: ${formatNgn(
                            pkg.priceNgn
                          )}\nSystem Specs: ${pkg.inverterCapacity} · ${pkg.batteryCapacity} · ${
                            pkg.panelQuantity
                          } Solar Panels (${pkg.panelWattage})\n\nAvailable for outright purchase or flexible weekly & monthly instalments up to 1 year. Sign in to apply online today!`
                        );
                      }
                    }
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                >
                  <option value="">-- Choose a product or solar package to auto-fill --</option>
                  <optgroup label="Solar Packages">
                    {packages.map((pkg) => (
                      <option key={pkg.id} value={`pkg:${pkg.id}`}>
                        {pkg.name} ({pkg.capacityKva}) — {formatNgn(pkg.priceNgn)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Individual Products">
                    {products.map((prod) => (
                      <option key={prod.id} value={`prod:${prod.id}`}>
                        {prod.name} ({prod.category})
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div className="text-xs">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Email Subject
                </label>
                <input
                  required
                  maxLength={160}
                  value={broadcastSubject}
                  onChange={(e) => setBroadcastSubject(e.target.value)}
                  placeholder="e.g. New Arrival: 5kVA Lithium Hybrid Inverter Now in Stock!"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>

              <div className="text-xs">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Announcement Message
                </label>
                <textarea
                  required
                  rows={6}
                  maxLength={4000}
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  placeholder="Describe the new solar product, pricing, warranty, and branch availability..."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm leading-relaxed"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sends email (when Resend email key is configured) and an instant dashboard
                  notification to all registered customers.
                </p>
                <button
                  type="submit"
                  disabled={sendingBroadcast}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {sendingBroadcast
                    ? 'Sending Broadcast...'
                    : `Send Mail to All Customers (${customerUsersList.length})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* F2. FLASH / SLASH SALES MANAGER (SUPER ADMIN) */}
      {tab === 'flash-sales' && isSuperAdmin && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                <Zap className="w-4 h-4" />
                Limited-Slot Customer Pop-Up Campaigns
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Flash &amp; Slash Sales Pop-Up Ads
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
                Active slash sales pop up automatically the moment signed-in customers access their
                account. Set exact buyer slot limits (e.g. 4 or 10 buyers) — slots are awarded strictly
                to the first buyers to complete verified payment.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const firstPkg = packages[0];
                const firstProd = products[0];
                const targetType: FlashSale['targetType'] = firstPkg ? 'package' : 'product';
                const targetId = firstPkg?.id || firstProd?.id || '';
                const targetName = firstPkg?.name || firstProd?.name || '';
                const originalPriceNgn = firstPkg?.priceNgn || firstProd?.priceNgn || 0;
                const targetImageUrl = firstPkg?.imageUrl || firstProd?.imageUrl || '';
                setFlashSaleError('');
                setEditingFlashSale({
                  id: `flash_${Date.now()}`,
                  title: '24-Hour Solar Slash Deal',
                  badgeText: 'FLASH SLASH SALE',
                  description:
                    'Limited promotional price drop for fast action! First verified buyers lock in this discounted price.',
                  targetType,
                  targetId,
                  targetName,
                  targetImageUrl,
                  originalPriceNgn,
                  flashPriceNgn: originalPriceNgn > 0 ? Math.round(originalPriceNgn * 0.85) : 0,
                  maxBuyers: 4,
                  claimedCount: 0,
                  claimedUserIds: [],
                  isActive: true,
                  status: 'ACTIVE',
                  endsAt: '',
                });
                setShowFlashSaleModal(true);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Slash Sale Pop-Up
            </button>
          </div>

          {flashSales.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center space-y-2">
              <Zap className="w-8 h-8 text-orange-500 mx-auto" />
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                No Flash / Slash Sales Created Yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Create a slash sale campaign above to show a targeted limited-slot offer when users sign in.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {flashSales.map((sale) => {
                const slotsLeft = Math.max(0, sale.maxBuyers - sale.claimedCount);
                const pctUsed = Math.min(
                  100,
                  Math.round((sale.claimedCount / Math.max(1, sale.maxBuyers)) * 100)
                );
                const savings = Math.max(0, sale.originalPriceNgn - sale.flashPriceNgn);
                return (
                  <div
                    key={sale.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider ${
                            sale.status === 'SOLD_OUT'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                              : sale.isActive
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {sale.status}
                        </span>
                        <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1.5">
                          {sale.title}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {sale.targetType === 'package' ? 'Package' : 'Product'}: {sale.targetName}
                        </p>
                      </div>
                      <span className="text-xs font-extrabold text-orange-700 dark:text-orange-400 font-mono-num shrink-0">
                        Save {formatNgn(savings)}
                      </span>
                    </div>

                    <div className="flex items-baseline gap-2.5">
                      <span className="text-xl font-extrabold text-slate-900 dark:text-white font-mono-num">
                        {formatNgn(sale.flashPriceNgn)}
                      </span>
                      <span className="text-xs line-through text-slate-400 font-mono-num">
                        {formatNgn(sale.originalPriceNgn)}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                      {sale.description}
                    </p>

                    <div className="space-y-1.5 pt-1">
                      <div className="flex justify-between text-[11px] font-semibold">
                        <span className="text-slate-600 dark:text-slate-300">Buyer Slots Claimed</span>
                        <span className="font-mono-num text-slate-900 dark:text-white">
                          {sale.claimedCount} / {sale.maxBuyers} ({slotsLeft} left)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            slotsLeft === 0 ? 'bg-red-500' : 'bg-orange-600'
                          }`}
                          style={{ width: `${pctUsed}%` }}
                        />
                      </div>
                    </div>

                    {sale.endsAt && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                        Ends: {new Date(sale.endsAt).toLocaleString('en-NG')}
                      </p>
                    )}

                    <div className="mt-auto pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleFlashSale(sale)}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {sale.isActive ? 'Pause Pop-Up' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFlashSaleError('');
                          setEditingFlashSale(sale);
                          setShowFlashSaleModal(true);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFlashSale(sale)}
                        className="ml-auto px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* G. INQUIRIES, REVIEWS, AUDIT & NOTIFICATIONS */}
      {tab === 'inquiries' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Service &amp; Contact Inquiries ({branchScopedInquiries.length})
            </h2>
            {branchScopedInquiries.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No inquiries yet.</p>
            ) : (
              <div className="space-y-3 max-h-[500px] overflow-y-auto">
                {branchScopedInquiries.map((inq) => (
                  <div
                    key={inq.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-2"
                  >
                    <div className="flex flex-wrap justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{inq.name}</p>
                        <p className="text-slate-500 dark:text-slate-400">
                          {inq.email} · {inq.phone} · {inq.branch || 'General'}
                        </p>
                      </div>
                      <select
                        value={inq.status}
                        disabled={staffRole === 'accounts_staff'}
                        onChange={async (e) => {
                          const nextStatus = e.target.value;
                          try {
                            assertWritableDb();
                            if (!supabase) throw new Error('Supabase client is not configured.');
                            const { error: upErr } = await supabase
                              .from('inquiries')
                              .update({ status: nextStatus })
                              .eq('id', inq.id);
                            if (upErr) {
                              throw new Error(upErr.message || 'Unable to update inquiry status.');
                            }
                            refreshAllStoreAndAdmin();
                            showNotice(`Inquiry from ${inq.name} marked ${nextStatus}.`);
                          } catch (err) {
                            console.error('Inquiry status update error:', err);
                            showError(err instanceof Error ? err.message : 'Unable to update inquiry status.');
                          }
                        }}
                        className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold disabled:opacity-50"
                      >
                        <option value="NEW">NEW</option>
                        <option value="IN_PROGRESS">IN_PROGRESS</option>
                        <option value="RESOLVED">RESOLVED</option>
                      </select>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">{inq.message}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Customer Reviews Moderation ({reviews.length})
              </h2>
              {reviews.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No submitted reviews yet.</p>
              ) : (
                <div className="space-y-3 max-h-64 overflow-y-auto">
                  {reviews.map((rev: Review) => (
                    <div
                      key={rev.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs space-y-2"
                    >
                      <div className="flex justify-between items-start gap-2">
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {rev.customerName} ({rev.location})
                          </p>
                          <p className="text-amber-500 flex items-center gap-0.5 mt-0.5">
                            {Array.from({ length: rev.rating }).map((_, idx) => (
                              <Star key={idx} className="w-3 h-3 fill-current" />
                            ))}
                          </p>
                        </div>
                        {(isSuperAdmin ||
                          staffRole === 'managing_director' ||
                          staffRole === 'manager') && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  const nextPub = !rev.isPublished;
                                  assertWritableDb();
                                  if (!supabase) throw new Error('Supabase client is not configured.');
                                  const { error: revErr } = await supabase
                                    .from('reviews')
                                    .update({ is_published: nextPub })
                                    .eq('id', rev.id);
                                  if (revErr) {
                                    throw new Error(revErr.message || 'Unable to update review.');
                                  }
                                  refreshAllStoreAndAdmin();
                                  showNotice(
                                    nextPub
                                      ? `Published review by ${rev.customerName}.`
                                      : `Unpublished review by ${rev.customerName}.`
                                  );
                                } catch (err) {
                                  console.error('Review update error:', err);
                                  showError(err instanceof Error ? err.message : 'Unable to update review.');
                                }
                              }}
                              className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                                rev.isPublished
                                  ? 'bg-emerald-700 text-white'
                                  : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {rev.isPublished ? 'Published' : 'Publish'}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  assertWritableDb();
                                  if (!supabase) throw new Error('Supabase client is not configured.');
                                  const { error: delErr } = await supabase
                                    .from('reviews')
                                    .delete()
                                    .eq('id', rev.id);
                                  if (delErr) {
                                    throw new Error(delErr.message || 'Unable to delete review.');
                                  }
                                  refreshAllStoreAndAdmin();
                                  showNotice(`Deleted review by ${rev.customerName}.`);
                                } catch (err) {
                                  console.error('Review delete error:', err);
                                  showError(err instanceof Error ? err.message : 'Unable to delete review.');
                                }
                              }}
                              className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              aria-label="Delete Review"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 italic">&ldquo;{rev.quote}&rdquo;</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Recent Audit &amp; Notification Logs ({auditLogs.length})
              </h2>
              <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                {auditLogs.slice(0, 15).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-100 dark:border-slate-800 p-2.5"
                  >
                    <p className="font-bold text-slate-900 dark:text-white">
                      {log.action} ·{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {log.actorEmail}
                      </span>
                    </p>
                    <p className="text-slate-700 dark:text-slate-300">{log.details}</p>
                    {log.reason && (
                      <p className="text-amber-800 dark:text-amber-300 font-semibold">
                        Reason: {log.reason}
                      </p>
                    )}
                  </div>
                ))}
                {notificationsList.slice(0, 5).map((n) => (
                  <div
                    key={n.id}
                    className="rounded-lg bg-emerald-50/50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900 p-2.5"
                  >
                    <p className="font-semibold text-emerald-900 dark:text-emerald-300">
                      Notification ({n.status}): {n.title}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* F2. FIELD REGISTRATIONS, AD-HOC TRACKING & TECHNICIAN SERVICE DISPATCH */}
      {tab === 'registrations' && (canRegisterCustomers || canViewRegistrationReports) && (
        <div className="space-y-6">
          {(canScheduleDelivery || isManagementStaff) && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Field Registrations &amp; Technician Dispatch
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Register phone-first customers, monitor daily field activity, or dispatch maintenance jobs to technicians.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStandaloneServiceModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                Assign Service / Maintenance Job
              </button>
            </div>
          )}

          {canRegisterCustomers && (
            <StaffCustomerRegistrationPanel
              defaultBranch={assignedBranch}
              onRegistered={() => {
                setRegAnalyticsRefresh((v) => v + 1);
                void loadAdminSupabaseData();
              }}
            />
          )}

          <RegistrationAnalyticsPanel
            isManagement={isManagementStaff || canViewRegistrationReports}
            refreshSignal={regAnalyticsRefresh}
          />

          {isManagementStaff && <StaffReferralPerformancePanel />}
        </div>
      )}

      {/* H. STAFF CREATION, ROLE & BRANCH ASSIGNMENTS, PERMISSIONS & SUPER ADMIN PASSWORD */}
      {tab === 'staff' && canManageStaff && (
        <div className="space-y-6">
          {/* Super Admin Email & Password Login Setup */}
          {isSuperAdmin && (
            <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/30 p-6">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    Super Admin Password Login Setup ({user.email})
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl">
                    Set or update your Email &amp; Password credential in Supabase Authentication so you
                    can sign in on the Login page using <strong>{user.email}</strong> and your chosen
                    password (or Continue with Google).
                  </p>
                </div>
                <form
                  onSubmit={handleLinkSuperAdminPassword}
                  className="flex flex-wrap items-center gap-2"
                >
                  <div className="relative">
                    <input
                      required
                      minLength={8}
                      type={showAdminPwd ? 'text' : 'password'}
                      value={adminPasswordInput}
                      onChange={(e) => setAdminPasswordInput(e.target.value)}
                      placeholder="At least 8 chars (letters + numbers)"
                      className="px-3.5 py-2 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm w-56"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPwd(!showAdminPwd)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                      aria-label="Toggle password visibility"
                    >
                      {showAdminPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={linkingPwd}
                    className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                  >
                    {linkingPwd ? 'Saving...' : 'Save Super Admin Password'}
                  </button>
                </form>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Create Brand-New Staff Login (Email & Password) */}
            <div className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Create New Staff Login Account
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Provision logins for Executives, Managers, Sales, Accounts, Technicians, or Ad-hoc Field Staff.
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateStaffLogin} className="space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Full Name
                    </label>
                    <input
                      required
                      value={newStaffName}
                      onChange={(e) => setNewStaffName(e.target.value)}
                      placeholder="e.g. Adebayo Tunde"
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number
                    </label>
                    <input
                      value={newStaffPhone}
                      onChange={(e) => setNewStaffPhone(e.target.value)}
                      placeholder="e.g. 080..."
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Staff Login Email
                  </label>
                  <input
                    required
                    type="email"
                    value={newStaffEmail}
                    onChange={(e) => setNewStaffEmail(e.target.value)}
                    placeholder="staff@offnotenergy.com"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Initial Password (min 8 chars)
                  </label>
                  <div className="relative">
                    <input
                      required
                      minLength={8}
                      type={showNewStaffPwd ? 'text' : 'password'}
                      value={newStaffPassword}
                      onChange={(e) => setNewStaffPassword(e.target.value)}
                      placeholder="Set staff password (at least 8 characters)"
                      className="w-full px-3 py-2.5 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewStaffPwd(!showNewStaffPwd)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                    >
                      {showNewStaffPwd ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Staff Role / Title
                    </label>
                    <select
                      value={newStaffRole}
                      onChange={(e) => {
                        const r = e.target.value as StaffRole;
                        setNewStaffRole(r);
                        if (r !== 'technician') setNewStaffCanRegisterCustomers(false);
                        if (r === 'ceo' || r === 'managing_director' || r === 'super_admin') {
                          setNewStaffBranch('Head Office');
                        } else if (newStaffBranch === 'Head Office') {
                          setNewStaffBranch(activeBranches[0]?.name || 'Dugbe Branch');
                        }
                      }}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    >
                      <option value="ceo">CEO (Executive Operations)</option>
                      <option value="managing_director">Managing Director</option>
                      <option value="manager">Manager</option>
                      <option value="sales_rep">Sales Rep (Branch)</option>
                      <option value="sales_staff">Sales Staff (Branch)</option>
                      <option value="accounts_staff">Accounts Staff</option>
                      <option value="technician">Technician (Field Installations)</option>
                      <option value="ad_hoc_staff">Ad-hoc Staff (Customer Onboarding)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Assigned Branch
                    </label>
                    <select
                      value={newStaffBranch}
                      onChange={(e) => setNewStaffBranch(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    >
                      {activeBranches.map((br) => (
                        <option key={br.id} value={br.name}>
                          {br.name}
                        </option>
                      ))}
                      <option value="Head Office">Head Office (All Branches)</option>
                    </select>
                  </div>
                </div>

                {newStaffRole === 'technician' && (
                  <label className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newStaffCanRegisterCustomers}
                      onChange={(e) => setNewStaffCanRegisterCustomers(e.target.checked)}
                      className="w-4 h-4 accent-emerald-700"
                    />
                    <span>Allow this Technician to register customers on the field</span>
                  </label>
                )}

                <button
                  type="submit"
                  disabled={creatingStaff}
                  className="w-full py-3 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {creatingStaff ? 'Creating Staff Login...' : 'Create Staff Login & Assign Role'}
                </button>
              </form>
            </div>

            {/* Assign Role to Existing Registered User */}
            <div className="lg:col-span-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Assign Role to Existing Registered User
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Authorized Management can promote or reassign existing accounts and set branch scope.
              </p>
              <form onSubmit={handleAssignStaff} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Registered User
                  </label>
                  <select
                    required
                    value={staffUidInput}
                    onChange={(e) => setStaffUidInput(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  >
                    <option value="">Select a registered user...</option>
                    {usersList
                      .filter((u) => u.uid !== user.uid && Boolean(u.email))
                      .map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.displayName} ({u.email})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Role
                    </label>
                    <select
                      value={staffRoleInput}
                      onChange={(e) => setStaffRoleInput(e.target.value as StaffRole)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    >
                      <option value="ceo">CEO</option>
                      <option value="managing_director">Managing Director</option>
                      <option value="manager">Manager</option>
                      <option value="sales_rep">Sales Rep</option>
                      <option value="sales_staff">Sales Staff</option>
                      <option value="accounts_staff">Accounts Staff</option>
                      <option value="technician">Technician</option>
                      <option value="ad_hoc_staff">Ad-hoc Staff</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Branch
                    </label>
                    <select
                      value={staffBranchInput}
                      onChange={(e) => setStaffBranchInput(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    >
                      {activeBranches.map((br) => (
                        <option key={br.id} value={br.name}>
                          {br.name}
                        </option>
                      ))}
                      <option value="Head Office">Head Office</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-lg bg-slate-900 dark:bg-slate-700 text-white font-bold hover:bg-slate-800 dark:hover:bg-slate-600 cursor-pointer"
                >
                  Assign / Update Existing User Role
                </button>
              </form>
            </div>
          </div>

          {/* Active Staff Directory */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Active Staff Directory ({staffList.length})
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Manage staff roles, assigned branches, active status, and optional per-technician customer registration access.
                </p>
              </div>
              {isSuperAdmin && (
                <button
                  type="button"
                  disabled={reconcilingStaff}
                  onClick={() => void runStaffReconciliation(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200 text-xs font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-50 cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5" />
                  {reconcilingStaff
                    ? 'Syncing Staff & Roles...'
                    : 'Sync @offnotenergy.com Staff & Roles'}
                </button>
              )}
            </div>
            {staffList.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No staff accounts loaded yet. Use the form above to provision staff logins.
              </p>
            ) : (
              <div className="space-y-3">
                {staffList.map((m) => {
                  const protectedSuperAdmin = m.role === 'super_admin' && !isSuperAdmin;
                  return (
                    <div
                      key={m.uid}
                      className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs"
                    >
                      <div>
                        <p className="font-bold text-sm text-slate-900 dark:text-white">
                          {m.displayName}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">{m.email}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          disabled={protectedSuperAdmin}
                          value={m.role}
                          onChange={(e) =>
                            handleUpdateStaffRoleBranch(
                              m,
                              e.target.value as StaffRole,
                              m.branch || activeBranches[0]?.name || 'Dugbe Branch'
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold disabled:opacity-60"
                        >
                          <option value="ceo">CEO</option>
                          <option value="managing_director">Managing Director</option>
                          <option value="manager">Manager</option>
                          <option value="sales_rep">Sales Rep</option>
                          <option value="sales_staff">Sales Staff</option>
                          <option value="accounts_staff">Accounts Staff</option>
                          <option value="technician">Technician</option>
                          <option value="ad_hoc_staff">Ad-hoc Staff</option>
                          {m.role === 'super_admin' && <option value="super_admin">Super Admin</option>}
                        </select>
                        <select
                          disabled={protectedSuperAdmin}
                          value={m.branch || activeBranches[0]?.name || 'Dugbe Branch'}
                          onChange={(e) =>
                            handleUpdateStaffRoleBranch(m, m.role, e.target.value)
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold disabled:opacity-60"
                        >
                          <option value="Head Office">Head Office</option>
                          {activeBranches.map((br) => (
                            <option key={br.id} value={br.name}>
                              {br.name}
                            </option>
                          ))}
                        </select>

                        {m.role === 'technician' && (
                          <button
                            type="button"
                            onClick={() => void handleToggleTechnicianRegistration(m)}
                            className={`px-2.5 py-1.5 rounded-lg font-bold border cursor-pointer ${
                              m.canRegisterCustomers
                                ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                            title="Grant or revoke permission for this technician to register customers"
                          >
                            {m.canRegisterCustomers
                              ? 'Can Register Customers'
                              : 'Installations Only'}
                          </button>
                        )}

                        {isSuperAdmin && (
                          <button
                            type="button"
                            disabled={!m.email || resettingEmail === m.email}
                            onClick={() => void handleAdminResetPassword(m.email, m.displayName)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
                            title="Send password reset email"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            {resettingEmail === m.email ? 'Sending...' : 'Reset Password'}
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={protectedSuperAdmin}
                          onClick={() => handleToggleStaffActive(m)}
                          className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer disabled:opacity-50 ${
                            m.active
                              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {m.active ? 'Active' : 'Disabled'}
                        </button>

                        {isSuperAdmin && (
                          <button
                            type="button"
                            disabled={
                              m.uid === user.uid ||
                              (profileId ? m.uid === profileId : false) ||
                              m.role === 'super_admin'
                            }
                            onClick={async () => {
                              if (m.uid === user.uid || (profileId && m.uid === profileId)) {
                                showError('You cannot remove your own Super Admin account.');
                                return;
                              }
                              try {
                                const idToken = await user.getAccessToken();
                                const res = await fetch('/api/admin/staff-update', {
                                  method: 'POST',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    Authorization: `Bearer ${idToken}`,
                                  },
                                  body: JSON.stringify({
                                    action: 'delete_staff',
                                    targetUid: m.uid,
                                  }),
                                });
                                const json = (await res.json().catch(() => ({}))) as { message?: string };
                                if (!res.ok) {
                                  throw new Error(json.message || 'Unable to remove staff member.');
                                }
                                void loadServerStaffDirectory();
                                refreshAllStoreAndAdmin();
                                showNotice(`Removed ${m.displayName} from staff directory.`);
                              } catch (err) {
                                console.error('Staff delete error:', err);
                                showError(
                                  err instanceof Error ? err.message : 'Unable to remove staff member.'
                                );
                              }
                            }}
                            className="p-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                            aria-label="Remove Staff"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Role Permissions Matrix */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 overflow-x-auto">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Role Permissions Matrix
            </h2>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="px-3 py-2">Permission</th>
                  {(
                    [
                      'ceo',
                      'managing_director',
                      'manager',
                      'sales_rep',
                      'sales_staff',
                      'accounts_staff',
                      'technician',
                      'ad_hoc_staff',
                    ] as StaffRole[]
                  ).map((r) => (
                    <th key={r} className="px-3 py-2 text-center uppercase whitespace-nowrap">
                      {STAFF_ROLE_LABELS[r]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[
                  { key: 'canManageProducts', label: 'Manage Products' },
                  { key: 'canManagePackages', label: 'Manage Solar Packages' },
                  { key: 'canApproveInstalments', label: 'Approve Instalments' },
                  { key: 'canVerifyPayments', label: 'Verify Payments' },
                  { key: 'canScheduleDelivery', label: 'Schedule Delivery' },
                  { key: 'canOverrideDeliveryLock', label: 'Override Delivery Lock' },
                  { key: 'canManageStaff', label: 'Create / Manage Staff' },
                  { key: 'canEditSettings', label: 'Edit Store Settings' },
                  { key: 'canRegisterCustomers', label: 'Register Customers (Field/Desk)' },
                  { key: 'canViewAssignedInstallations', label: 'Assigned Field Installations' },
                  { key: 'canViewRegistrationReports', label: 'View Registration Analytics' },
                ].map((perm) => (
                  <tr key={perm.key}>
                    <td className="px-3 py-2.5 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {perm.label}
                    </td>
                    {(
                      [
                        'ceo',
                        'managing_director',
                        'manager',
                        'sales_rep',
                        'sales_staff',
                        'accounts_staff',
                        'technician',
                        'ad_hoc_staff',
                      ] as StaffRole[]
                    ).map((r) => {
                      const rp = rolePermsMap[r] || DEFAULT_ROLE_PERMISSIONS[r];
                      const checked = Boolean(rp[perm.key as keyof RolePermission]);
                      const canEditMatrix =
                        isSuperAdmin || staffRole === 'ceo' || staffRole === 'managing_director';
                      return (
                        <td key={r} className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            disabled={!canEditMatrix}
                            checked={checked}
                            onChange={(e) => {
                              const next = { ...rp, [perm.key]: e.target.checked };
                              void handleSaveRolePermission(r, next);
                            }}
                            className="w-4 h-4 accent-emerald-700 cursor-pointer disabled:opacity-50"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* STORE LAUNCH CONTROL & WAITLIST MANAGEMENT */}
      {tab === 'launch' && canManageLaunch && (() => {
        const currentLaunchStatus: StoreStatus =
          launchOverview?.launchState?.storeStatus || storeSettings.storeStatus || 'PRE-LAUNCH';
        const waitlistRows = launchOverview?.waitlistUsers || [];
        const jobs = launchOverview?.notificationJobs || [];
        const launchAudits = launchOverview?.auditLogs || [];
        const pendingJobCount = jobs.filter(
          (j) => j.status === 'QUEUED' || j.status === 'FAILED' || j.status === 'PENDING'
        ).length;
        return (
          <div className="space-y-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Rocket className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      Official Store Launch &amp; Waitlist Control
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-md text-xs font-extrabold uppercase tracking-wider ${
                        currentLaunchStatus === 'LIVE'
                          ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300'
                          : currentLaunchStatus === 'PAUSED'
                            ? 'bg-red-100 dark:bg-red-950/70 text-red-800 dark:text-red-300'
                            : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-300'
                      }`}
                    >
                      {currentLaunchStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Public storefront visitors see the Pre-Launch Waitlist screen until management explicitly clicks{' '}
                    <strong>PUBLISH STORE</strong>. Planned date/time timers never auto-launch without manual sign-off.
                  </p>
                  <p className="text-xs font-mono-num text-slate-500 dark:text-slate-400">
                    Canonical Store Link:{' '}
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {launchOverview?.readiness?.canonicalUrl || OFFICIAL_PRODUCTION_URL}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={loadingLaunchOverview}
                    onClick={() => void loadLaunchOverview()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingLaunchOverview ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                  {currentLaunchStatus !== 'LIVE' && (
                    <button
                      type="button"
                      disabled={publishingStore}
                      onClick={() => setConfirmPublishModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-extrabold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                    >
                      <Rocket className="w-3.5 h-3.5" />
                      PUBLISH STORE
                    </button>
                  )}
                  {currentLaunchStatus === 'LIVE' && (
                    <>
                      <button
                        type="button"
                        disabled={pausingStore}
                        onClick={() => void handlePauseOrPrelaunchStore('PAUSED')}
                        className="px-3.5 py-2 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
                      >
                        Pause Store
                      </button>
                      <button
                        type="button"
                        disabled={pausingStore}
                        onClick={() => void handlePauseOrPrelaunchStore('PRE-LAUNCH')}
                        className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                      >
                        Return to Pre-Launch
                      </button>
                    </>
                  )}
                  {currentLaunchStatus === 'PAUSED' && (
                    <button
                      type="button"
                      disabled={pausingStore}
                      onClick={() => void handlePauseOrPrelaunchStore('PRE-LAUNCH')}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      Return to Pre-Launch
                    </button>
                  )}
                </div>
              </div>

              {launchOverviewError && (
                <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-800 dark:text-red-300 flex items-center justify-between gap-3">
                  <span>{launchOverviewError}</span>
                  <button
                    type="button"
                    onClick={() => void loadLaunchOverview()}
                    className="px-2.5 py-1 rounded border border-red-300 dark:border-red-800 font-bold hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {confirmPublishModalOpen && (
                <div className="rounded-xl border-2 border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 space-y-3 text-xs">
                  <p className="font-bold text-sm text-slate-900 dark:text-white">
                    Confirm Official Public Store Launch?
                  </p>
                  <p className="text-slate-700 dark:text-slate-300">
                    This immediately unlocks the public storefront at{' '}
                    <strong>{launchOverview?.readiness?.canonicalUrl || OFFICIAL_PRODUCTION_URL}</strong>, flips all{' '}
                    <strong>{launchOverview?.pendingWaitlistCount ?? waitlistRows.length}</strong> waitlisted profiles to{' '}
                    <strong>ACTIVE</strong>, and dispatches Email &amp; SMS launch notifications (or queues undelivered alerts for retry).
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={publishingStore}
                      onClick={() => void handlePublishStoreLive()}
                      className="px-4 py-2 rounded-lg bg-emerald-700 text-white font-extrabold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                    >
                      {publishingStore ? 'Publishing Store & Notifying Waitlist...' : 'Confirm & Go LIVE Now'}
                    </button>
                    <button
                      type="button"
                      disabled={publishingStore}
                      onClick={() => setConfirmPublishModalOpen(false)}
                      className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <span className="text-slate-500 dark:text-slate-400 block">Pending Waitlist Sign-Ups</span>
                  <span className="text-2xl font-extrabold font-mono-num text-slate-900 dark:text-white mt-1 block">
                    {launchOverview?.pendingWaitlistCount ?? waitlistRows.length}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <span className="text-slate-500 dark:text-slate-400 block">Email Gateway (Resend)</span>
                  <span
                    className={`text-sm font-extrabold mt-1 block ${
                      launchOverview?.readiness?.emailConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {launchOverview?.readiness?.emailConfigured ? 'Connected & Ready' : 'Not Configured (Queues Jobs)'}
                  </span>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <span className="text-slate-500 dark:text-slate-400 block">SMS Gateway (Termii / Webhook)</span>
                  <span
                    className={`text-sm font-extrabold mt-1 block ${
                      launchOverview?.readiness?.smsConfigured
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {launchOverview?.readiness?.smsConfigured ? 'Connected & Ready' : 'Not Configured (Queues Jobs)'}
                  </span>
                </div>
              </div>

              <form onSubmit={handleSaveLaunchSettings} className="space-y-4 border-t border-slate-100 dark:border-slate-800 pt-4 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Planned Launch Date
                    </label>
                    <input
                      type="date"
                      value={launchDateInput}
                      onChange={(e) => setLaunchDateInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Planned Launch Time (WAT)
                    </label>
                    <input
                      type="time"
                      value={launchTimeInput}
                      onChange={(e) => setLaunchTimeInput(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={launchScheduleEnabled}
                        onChange={(e) => setLaunchScheduleEnabled(e.target.checked)}
                        className="accent-emerald-700"
                      />
                      Display countdown on waitlist page (manual launch required)
                    </label>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Official Launch Announcement Message (Email &amp; In-App)
                  </label>
                  <textarea
                    rows={3}
                    value={launchAnnouncementInput}
                    onChange={(e) => setLaunchAnnouncementInput(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingLaunchSettings}
                  className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-700 text-white font-bold hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingLaunchSettings ? 'Saving Schedule...' : 'Save Planned Launch Schedule'}
                </button>
              </form>
            </div>

            {/* Waitlist Registrations Table */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Registered Pre-Launch Waitlist Customers ({waitlistRows.length})
                </h3>
                {pendingJobCount > 0 && (
                  <button
                    type="button"
                    disabled={retryingLaunchJobs}
                    onClick={() => void handleRetryLaunchNotifications()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 disabled:opacity-60 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {retryingLaunchJobs
                      ? 'Retrying...'
                      : `Retry ${pendingJobCount} Queued/Failed Notifications`}
                  </button>
                )}
              </div>
              {waitlistRows.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No waitlist registrations recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="px-5 py-3">Customer</th>
                        <th className="px-5 py-3">Phone</th>
                        <th className="px-5 py-3">Waitlist Status</th>
                        <th className="px-5 py-3">Email Delivery</th>
                        <th className="px-5 py-3">SMS Delivery</th>
                        <th className="px-5 py-3">Joined</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {waitlistRows.map((w) => (
                        <tr key={String(w.id)}>
                          <td className="px-5 py-3">
                            <p className="font-bold text-slate-900 dark:text-white">
                              {String(w.display_name || 'Customer')}
                            </p>
                            <p className="text-slate-500 dark:text-slate-400">
                              {String(w.email || '')}
                            </p>
                          </td>
                          <td className="px-5 py-3 font-mono-num text-slate-700 dark:text-slate-300">
                            {String(w.phone || '—')}
                          </td>
                          <td className="px-5 py-3 font-bold">
                            <span
                              className={
                                w.waitlist_status === 'ACTIVE'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }
                            >
                              {String(w.waitlist_status || 'WAITLIST')}
                            </span>
                          </td>
                          <td className="px-5 py-3 font-semibold text-slate-700 dark:text-slate-300">
                            {String(w.launch_email_status || 'PENDING')}
                          </td>
                          <td className="px-5 py-3 font-semibold text-slate-700 dark:text-slate-300">
                            {String(w.launch_sms_status || 'PENDING')}
                          </td>
                          <td className="px-5 py-3 font-mono-num text-slate-500 dark:text-slate-400">
                            {String(w.waitlist_joined_at || w.created_at || '').split('T')[0]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {launchAudits.length > 0 && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Launch Control Audit History
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {launchAudits.slice(0, 10).map((log) => (
                    <div key={String(log.id)} className="py-2 flex flex-wrap justify-between gap-2">
                      <div>
                        <span className="font-bold text-emerald-800 dark:text-emerald-400 mr-2">
                          {String(log.action || '')}
                        </span>
                        <span className="text-slate-700 dark:text-slate-300">
                          {String(log.notes || log.details || '')}
                        </span>
                      </div>
                      <span className="font-mono-num text-slate-500 dark:text-slate-400">
                        {String(log.created_at || '').replace('T', ' ').slice(0, 16)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* I. SETTINGS, POLICIES & SUPER ADMIN BRANDING / BANNERS */}
      {tab === 'settings' && (canEditSettings || isSuperAdmin) && (
        <div className="space-y-6">
          {isSuperAdmin && (
            <>
              {/* Super-Admin-Only Payment Gateway Control & Permanent Server Keys Status */}
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 space-y-5">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <CreditCard className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                      Paystack Titan Gateway &amp; Manual Bank Transfer Control (Super Admin Only)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      <strong>Paystack Titan</strong> is the sole online payment gateway across checkout and instalments.
                      Direct Bank Transfer stays hidden by default unless you enable it below as a temporary fallback.
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-md text-xs font-extrabold uppercase tracking-wider shrink-0 ${
                      gatewayConfig.paystackConfigured
                        ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-300'
                    }`}
                  >
                    Paystack Titan: {gatewayConfig.paystackConfigured ? `Connected (${gatewayConfig.mode})` : 'Needs Server Keys'}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        Manual Direct Bank Transfer Fallback
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          Boolean(storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled)
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {Boolean(storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled)
                          ? 'VISIBLE TO CUSTOMERS'
                          : 'HIDDEN (PAYSTACK TITAN ONLY)'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Turn this ON only if Paystack Titan experiences temporary downtime. When OFF, checkout and instalment screens block manual bank transfer submissions server-side.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={togglingBankTransfer}
                    onClick={() =>
                      void handleToggleBankTransfer(
                        !Boolean(storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled)
                      )
                    }
                    className={`px-4 py-2.5 rounded-xl text-xs font-extrabold transition shrink-0 cursor-pointer disabled:opacity-60 ${
                      Boolean(storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled)
                        ? 'bg-amber-600 text-white hover:bg-amber-700'
                        : 'bg-emerald-700 text-white hover:bg-emerald-800'
                    }`}
                  >
                    {togglingBankTransfer
                      ? 'Updating...'
                      : Boolean(storeSettings.bankTransferEnabled ?? gatewayConfig.bankTransferEnabled)
                        ? 'Disable Bank Transfer (Paystack Only)'
                        : 'Enable Manual Bank Transfer Fallback'}
                  </button>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      Permanent Server Environment Connections (Read-Only)
                    </h3>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Secrets stay permanently in server environment variables (Vercel / hosting env) and are never stored in browser storage.
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    {[
                      {
                        label: 'Paystack Titan',
                        ok: Boolean(gatewayConfig.paystackConfigured),
                        detail: gatewayConfig.paystackConfigured
                          ? `Connected (${gatewayConfig.mode})`
                          : 'Set PAYSTACK_SECRET_KEY & VITE_PAYSTACK_PUBLIC_KEY',
                      },
                      {
                        label: 'Resend Transactional Email',
                        ok: Boolean(gatewayConfig.resendConfigured),
                        detail: gatewayConfig.resendConfigured
                          ? 'RESEND_API_KEY Connected'
                          : 'Set RESEND_API_KEY in server env',
                      },
                      {
                        label: 'Gmail / SMTP Fallback',
                        ok: Boolean(gatewayConfig.smtpConfigured),
                        detail: gatewayConfig.smtpConfigured
                          ? 'SMTP Credentials Ready'
                          : 'Optional GMAIL_APP_PASSWORD',
                      },
                      {
                        label: 'Supabase Database & Auth',
                        ok: Boolean(gatewayConfig.supabaseConfigured && gatewayConfig.supabaseSecretPresent),
                        detail:
                          gatewayConfig.supabaseConfigured && gatewayConfig.supabaseSecretPresent
                            ? 'URL & Secret Key Connected'
                            : 'Check SUPABASE_SECRET_KEY',
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800 dark:text-slate-200">
                            {item.label}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                              item.ok
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            {item.ok ? 'Connected' : 'Missing'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.detail}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Super-Admin-Only Editable Checkout Delivery Zone Fees */}
              <DeliveryZonesEditorCard
                currentZones={storeSettings.deliveryZones}
                isSuperAdmin={isSuperAdmin}
                getAccessToken={async () => {
                  if (!user) throw new Error('You must be signed in as Super Admin.');
                  return user.getAccessToken();
                }}
                onSaved={(savedZones, message) => {
                  setSettingsForm((prev) => ({ ...prev, deliveryZones: savedZones }));
                  window.dispatchEvent(
                    new CustomEvent('offnot-settings-patched', {
                      detail: { deliveryZones: savedZones },
                    })
                  );
                  refreshAllStoreAndAdmin();
                  showNotice(message);
                }}
                onError={(message) => showError(message)}
              />

              {/* Super-Admin-Only Website Logo, Standalone App Icon & Favicon Manager */}
              <form
                onSubmit={handleSaveBranding}
                className="rounded-2xl border border-emerald-200 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <ImageIcon className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                      Website Logo, App Icon &amp; Favicon (Super Admin Only)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Changes here reflect immediately across the navigation header, footer,
                      receipts, standalone <strong>OE Pay-Small</strong> app icon, and browser tab icon.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-xs">
                  {/* Website Logo */}
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Website Brand Logo
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Recommended size: <strong>400 × 160 px</strong> (PNG or JPG)
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={savingBranding}
                        onClick={() =>
                          void persistBranding(
                            DEFAULT_LOGO_URL,
                            brandingFaviconUrl,
                            brandingAppIconUrl,
                            'Website logo reset to default across the storefront.'
                          )
                        }
                        className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Reset Default
                      </button>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="w-20 h-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1.5 flex items-center justify-center shrink-0">
                        <img
                          src={brandingLogoUrl || DEFAULT_LOGO_URL}
                          alt="Website Logo Preview"
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-4 h-4" />
                        Upload Logo
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'logo',
                              });
                              await persistBranding(
                                url,
                                brandingFaviconUrl,
                                brandingAppIconUrl,
                                'Website logo uploaded to Storage and saved live across the storefront.'
                              );
                            } catch (err) {
                              showError(err instanceof Error ? err.message : 'Unable to process logo.');
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={brandingLogoUrl}
                      onChange={(e) => setBrandingLogoUrl(e.target.value)}
                      placeholder="Or paste Logo image URL"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>

                  {/* Standalone App Icon (OE Pay-Small) */}
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          OE Pay-Small App Icon
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Recommended size: <strong>512 × 512 px</strong> (auto-rounded tile)
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={savingBranding}
                        onClick={() =>
                          void persistBranding(
                            brandingLogoUrl,
                            brandingFaviconUrl,
                            DEFAULT_APP_ICON_URL,
                            'OE Pay-Small standalone app icon reset to default.'
                          )
                        }
                        className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Reset Default
                      </button>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white overflow-hidden shadow-xs flex items-center justify-center shrink-0">
                        <img
                          src={brandingAppIconUrl || DEFAULT_APP_ICON_URL}
                          alt="OE Pay-Small App Icon Preview"
                          className="w-full h-full object-contain rounded-2xl"
                        />
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-4 h-4" />
                        Upload App Icon
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'app-icon',
                                maxWidth: 512,
                                maxHeight: 512,
                                roundedAppIcon: true,
                                preferPng: true,
                              });
                              await persistBranding(
                                brandingLogoUrl,
                                brandingFaviconUrl,
                                url,
                                'OE Pay-Small app icon uploaded to Storage and saved live.'
                              );
                            } catch (err) {
                              showError(
                                err instanceof Error ? err.message : 'Unable to process app icon.'
                              );
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={brandingAppIconUrl}
                      onChange={(e) => setBrandingAppIconUrl(e.target.value)}
                      placeholder="Or paste App Icon image URL"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>

                  {/* Website Favicon */}
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Browser Tab Favicon
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Recommended size: <strong>512 × 512 px</strong> (1:1 square PNG)
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={savingBranding}
                        onClick={() =>
                          void persistBranding(
                            brandingLogoUrl,
                            DEFAULT_FAVICON_URL,
                            brandingAppIconUrl,
                            'Website favicon reset to default.'
                          )
                        }
                        className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Reset Default
                      </button>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="w-14 h-14 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-2 flex items-center justify-center shrink-0">
                        <img
                          src={brandingFaviconUrl || DEFAULT_FAVICON_URL}
                          alt="Favicon Preview"
                          className="w-8 h-8 object-contain"
                        />
                      </div>
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-4 h-4" />
                        Upload Favicon
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'favicon',
                              });
                              await persistBranding(
                                brandingLogoUrl,
                                url,
                                brandingAppIconUrl,
                                'Website favicon uploaded to Storage and saved live.'
                              );
                            } catch (err) {
                              showError(
                                err instanceof Error ? err.message : 'Unable to process favicon.'
                              );
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={brandingFaviconUrl}
                      onChange={(e) => setBrandingFaviconUrl(e.target.value)}
                      placeholder="Or paste Favicon URL"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingBranding}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingBranding ? 'Updating Branding...' : 'Save Logo, App Icon & Favicon'}
                </button>
              </form>

              {/* Super-Admin-Only Homepage Hero Showcase Editor */}
              <form
                onSubmit={handleSaveHeroShowcase}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Zap className="w-5 h-5 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        Homepage Hero Showcase (Super Admin Only)
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Update the residential solar installation hero photo, two hardware preview thumbnails,
                        headline, and key highlight boxes shown on the homepage anytime.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHeroForm({ ...DEFAULT_HERO_SHOWCASE })}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Default Showcase
                  </button>
                </div>

                {/* Live Mini Preview */}
                <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900 p-4 sm:p-5 text-white min-h-[210px] flex flex-col justify-between">
                  {(heroForm.heroMainImageUrl || DEFAULT_HERO_SHOWCASE.heroMainImageUrl) && (
                    <img
                      src={heroForm.heroMainImageUrl || DEFAULT_HERO_SHOWCASE.heroMainImageUrl}
                      alt="Homepage Hero Preview"
                      className="absolute inset-0 w-full h-full object-cover object-center"
                    />
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/55 to-slate-950/25" />
                  <div className="relative z-10 flex items-start justify-between gap-3">
                    <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-slate-950/75 border border-white/15 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                      {heroForm.heroBadgeText || DEFAULT_HERO_SHOWCASE.heroBadgeText}
                    </span>
                    <div className="flex items-center gap-2">
                      {heroForm.heroThumbOneUrl && (
                        <div className="w-11 h-11 rounded-lg bg-white p-1 border border-white/20 overflow-hidden">
                          <img
                            src={heroForm.heroThumbOneUrl}
                            alt={heroForm.heroThumbOneAlt || 'Hardware 1'}
                            className="w-full h-full object-contain"
                          />
                        </div>
                      )}
                      {heroForm.heroThumbTwoUrl && (
                        <div className="w-11 h-11 rounded-lg bg-white p-1 border border-white/20 overflow-hidden">
                          <img
                            src={heroForm.heroThumbTwoUrl}
                            alt={heroForm.heroThumbTwoAlt || 'Hardware 2'}
                            className="w-full h-full object-contain"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="relative z-10 pt-8 space-y-2.5">
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-amber-300">
                        {heroForm.heroEyebrowText}
                      </p>
                      <p className="text-sm font-extrabold leading-snug">{heroForm.heroTitleText}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/15 text-[11px]">
                      <div>
                        <p className="text-emerald-300">{heroForm.heroMetricOneLabel}</p>
                        <p className="font-bold">{heroForm.heroMetricOneValue}</p>
                      </div>
                      <div>
                        <p className="text-amber-300">{heroForm.heroMetricTwoLabel}</p>
                        <p className="font-bold">{heroForm.heroMetricTwoValue}</p>
                      </div>
                      <div>
                        <p className="text-emerald-300">{heroForm.heroMetricThreeLabel}</p>
                        <p className="font-bold">{heroForm.heroMetricThreeValue}</p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Main Showcase Image & Hardware Thumbnails */}
                <div className="grid lg:grid-cols-3 gap-4 text-xs">
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Main Hero Installation Photo
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Size: <strong>1600 × 1000 px</strong> (16:10 landscape)
                        </span>
                      </div>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-3.5 h-3.5" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'hero-main',
                              });
                              setHeroForm((prev) => ({ ...prev, heroMainImageUrl: url }));
                              showNotice('Hero photo uploaded to Supabase Storage. Click Save Hero Showcase to publish.');
                            } catch (err) {
                              showError(err instanceof Error ? err.message : 'Unable to process hero photo.');
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={heroForm.heroMainImageUrl}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMainImageUrl: e.target.value })}
                      placeholder="Paste main hero image URL or upload above"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Hardware Thumbnail 1 (Optional)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Size: <strong>500 × 500 px</strong> (1:1 square)
                        </span>
                      </div>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-3.5 h-3.5" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'hero-thumbs',
                              });
                              setHeroForm((prev) => ({ ...prev, heroThumbOneUrl: url }));
                            } catch (err) {
                              showError(err instanceof Error ? err.message : 'Unable to process thumbnail.');
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={heroForm.heroThumbOneUrl}
                      onChange={(e) => setHeroForm({ ...heroForm, heroThumbOneUrl: e.target.value })}
                      placeholder="Image URL (leave empty to hide)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      value={heroForm.heroThumbOneAlt}
                      onChange={(e) => setHeroForm({ ...heroForm, heroThumbOneAlt: e.target.value })}
                      placeholder="Label (e.g. Itel Hybrid Inverter)"
                      maxLength={120}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>

                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-950/50">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800 dark:text-slate-200 block">
                          Hardware Thumbnail 2 (Optional)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Size: <strong>500 × 500 px</strong> (1:1 square)
                        </span>
                      </div>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                        <Upload className="w-3.5 h-3.5" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const file = input.files?.[0];
                            if (!file) return;
                            try {
                              const url = await uploadImageToOffnotStorage(file, {
                                bucket: 'brand-assets',
                                folder: 'hero-thumbs',
                              });
                              setHeroForm((prev) => ({ ...prev, heroThumbTwoUrl: url }));
                            } catch (err) {
                              showError(err instanceof Error ? err.message : 'Unable to process thumbnail.');
                            } finally {
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                    </div>
                    <input
                      value={heroForm.heroThumbTwoUrl}
                      onChange={(e) => setHeroForm({ ...heroForm, heroThumbTwoUrl: e.target.value })}
                      placeholder="Image URL (leave empty to hide)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      value={heroForm.heroThumbTwoAlt}
                      onChange={(e) => setHeroForm({ ...heroForm, heroThumbTwoAlt: e.target.value })}
                      placeholder="Label (e.g. Wall-Mount Lithium Battery)"
                      maxLength={120}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>

                {/* Showcase Copy & Metric Boxes */}
                <div className="grid sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Top Badge Label
                    </label>
                    <input
                      value={heroForm.heroBadgeText}
                      onChange={(e) => setHeroForm({ ...heroForm, heroBadgeText: e.target.value })}
                      maxLength={80}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Eyebrow Tagline
                    </label>
                    <input
                      value={heroForm.heroEyebrowText}
                      onChange={(e) => setHeroForm({ ...heroForm, heroEyebrowText: e.target.value })}
                      maxLength={120}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Showcase Headline
                    </label>
                    <input
                      value={heroForm.heroTitleText}
                      onChange={(e) => setHeroForm({ ...heroForm, heroTitleText: e.target.value })}
                      maxLength={220}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-4 text-xs">
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="font-bold text-slate-700 dark:text-slate-300">Metric Box 1</p>
                    <input
                      value={heroForm.heroMetricOneLabel}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricOneLabel: e.target.value })}
                      placeholder="Label"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      value={heroForm.heroMetricOneValue}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricOneValue: e.target.value })}
                      placeholder="Value"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="font-bold text-slate-700 dark:text-slate-300">Metric Box 2</p>
                    <input
                      value={heroForm.heroMetricTwoLabel}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricTwoLabel: e.target.value })}
                      placeholder="Label"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      value={heroForm.heroMetricTwoValue}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricTwoValue: e.target.value })}
                      placeholder="Value"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3">
                    <p className="font-bold text-slate-700 dark:text-slate-300">Metric Box 3</p>
                    <input
                      value={heroForm.heroMetricThreeLabel}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricThreeLabel: e.target.value })}
                      placeholder="Label"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                    <input
                      value={heroForm.heroMetricThreeValue}
                      onChange={(e) => setHeroForm({ ...heroForm, heroMetricThreeValue: e.target.value })}
                      placeholder="Value"
                      maxLength={80}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingHero}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingHero ? 'Saving Hero Showcase...' : 'Save Hero Showcase'}
                </button>
              </form>

              {/* Super-Admin-Only Featured Sections Images */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <ImageIcon className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                      Featured Sections Images (Super Admin Only)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Upload custom category images for the homepage &ldquo;Featured sections&rdquo;
                      strip. Recommended size: <strong className="text-slate-700 dark:text-slate-200">400 × 400 px</strong> (1:1 Square).
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={savingAllFeatured}
                    onClick={() => void handleSaveAllFeaturedSections()}
                    className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                  >
                    {savingAllFeatured ? 'Saving All...' : 'Save All Section Images'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 text-xs">
                  {DEFAULT_FEATURED_SECTIONS.map((sec) => {
                    const currentUrl = featuredForm[sec.key] || sec.imageUrl;
                    const savingThis = savingFeaturedKey === sec.docId;
                    return (
                      <div
                        key={sec.docId}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 p-3.5 space-y-2.5 flex flex-col"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-slate-900 dark:text-white truncate">
                            {sec.label}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setFeaturedForm((prev) => ({ ...prev, [sec.key]: sec.imageUrl }))
                            }
                            className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
                          >
                            Reset
                          </button>
                        </div>

                        <div className="w-full max-w-[140px] mx-auto aspect-square rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2 flex items-center justify-center overflow-hidden">
                          {sanitizeCatalogImageUrl(currentUrl, '') ? (
                            <img
                              src={sanitizeCatalogImageUrl(currentUrl, '')}
                              alt={sec.label}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <ImageIcon className="w-8 h-8 text-slate-300 dark:text-slate-600" />
                          )}
                        </div>

                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Recommended: <strong>400 × 400 px</strong> (original quality preserved)
                        </div>

                        <label className="inline-flex items-center justify-center gap-1.5 w-full py-1.5 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700">
                          <Upload className="w-3.5 h-3.5" />
                          Upload Image
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            className="hidden"
                            onChange={async (e) => {
                              const input = e.currentTarget;
                              const file = input.files?.[0];
                              if (!file) return;
                              try {
                                const url = await uploadImageToOffnotStorage(file, {
                                  bucket: 'brand-assets',
                                  folder: `featured-${sec.docId}`,
                                });
                                setFeaturedForm((prev) => ({ ...prev, [sec.key]: url }));
                              } catch (err) {
                                showError(
                                  err instanceof Error ? err.message : 'Unable to upload image.'
                                );
                              } finally {
                                input.value = '';
                              }
                            }}
                          />
                        </label>

                        <input
                          value={currentUrl}
                          onChange={(e) =>
                            setFeaturedForm((prev) => ({ ...prev, [sec.key]: e.target.value }))
                          }
                          placeholder="Or paste image URL"
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-xs"
                        />

                        <button
                          type="button"
                          disabled={savingThis || savingAllFeatured}
                          onClick={() =>
                            void handleSaveFeaturedSection(sec.docId, sec.key, sec.label, currentUrl)
                          }
                          className="mt-auto w-full py-2 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                        >
                          {savingThis ? 'Saving...' : 'Save Image'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Super-Admin-Only Responsive Header Slideshow Banner Manager */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      Header Slideshow Banners (Auto-rotates every 3s)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Shown at the top of Home, Shop, Solar Packages, Contact Us, and My Account.
                      Canva size: <strong className="text-slate-700 dark:text-slate-200">1600 × 200 px</strong> (or{' '}
                      <strong className="text-slate-700 dark:text-slate-200">1200 × 150 px</strong> · 8:1 Header Banner) — exact same height as the text banner on Laptop, Tablet, iOS &amp; Android.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={seedingBanners}
                      onClick={() => void handleSeedDefaultBanners()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5" />
                      {seedingBanners ? 'Restoring...' : 'Restore Default Banners'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBanner({
                          id: `ban_${Date.now()}`,
                          title: '',
                          subtitle: '',
                          ctaText: 'Explore Offers',
                          ctaRoute: 'packages',
                          imageUrl: '',
                          themeVariant: 'emerald',
                          displayMode: 'image_only',
                          sortOrder: banners.length + 1,
                          isActive: true,
                        });
                        setShowBannerModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Add Banner Slide
                    </button>
                  </div>
                </div>

                {banners.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No slides configured yet. Add a slide or sync default slides.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {banners.map((b) => {
                      const isCleanImg = b.displayMode === 'image_only' && Boolean(b.imageUrl);
                      return (
                      <div
                        key={b.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs"
                      >
                        {isCleanImg ? (
                          <div className="w-full max-w-3xl aspect-[8/1] rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-transparent relative">
                            <img
                              src={b.imageUrl}
                              alt={b.title || 'Promotional Banner'}
                              className="w-full h-full object-cover block"
                            />
                          </div>
                        ) : (
                          <div className="w-full max-w-3xl aspect-[8/1] min-h-[54px] rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700 bg-emerald-800 text-white flex items-center justify-between px-4 relative">
                            {b.imageUrl && (
                              <img
                                src={b.imageUrl}
                                alt={b.title}
                                className="absolute inset-0 w-full h-full object-cover"
                              />
                            )}
                            {b.imageUrl && (
                              <div className="absolute inset-0 bg-slate-950/60" />
                            )}
                            <div className="relative z-10 flex items-center gap-2 truncate">
                              <span className="font-bold truncate">{b.title}</span>
                              {b.subtitle && (
                                <span className="hidden sm:inline opacity-85 truncate">
                                  — {b.subtitle}
                                </span>
                              )}
                            </div>
                            <span className="relative z-10 px-2 py-0.5 rounded bg-white/95 text-slate-900 font-bold text-[10px] shrink-0">
                              {b.ctaText}
                            </span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-400">
                            <span className="font-mono-num font-bold text-slate-800 dark:text-slate-200">
                              Order #{b.sortOrder}
                            </span>
                            <span>·</span>
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {isCleanImg ? 'Clean Image Only' : 'Text & Theme Banner'}
                            </span>
                            <span>·</span>
                            <span>Route: /{b.ctaRoute}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleToggleBannerActive(b)}
                              className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                                b.isActive
                                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {b.isActive ? 'Active' : 'Paused'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingBanner({ ...b });
                                setShowBannerModal(true);
                              }}
                              className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteBanner(b)}
                              className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              aria-label="Delete Banner"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {canEditSettings && (
            <form
              onSubmit={handleSaveSettings}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6"
            >
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Official Bank Details, Instalment Pricing, Contacts, Branches &amp; Policies
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Official Bank Name
                  </label>
                  <input
                    value={settingsForm.bankName}
                    onChange={(e) => setSettingsForm({ ...settingsForm, bankName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Account Name
                  </label>
                  <input
                    value={settingsForm.bankAccountName}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, bankAccountName: e.target.value })
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Account Number
                  </label>
                  <input
                    value={settingsForm.bankAccountNumber}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, bankAccountNumber: e.target.value })
                    }
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                  />
                </div>
              </div>

              {/* Super Admin-Only Pay Once + Weekly + Monthly Service Charge Configuration */}
              {!isSuperAdmin ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 sm:p-5 space-y-2 text-xs">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Pay Once, Weekly &amp; Monthly Service Charge Rates (Super Admin Only)
                  </h3>
                  <p className="text-slate-600 dark:text-slate-300">
                    Current active rates — Pay Once:{' '}
                    <strong>{pricingConfigForm.payOnceRate?.percent ?? 0}%</strong> · Monthly:{' '}
                    <strong>
                      {
                        ALL_MONTHLY_CONFIG_DURATIONS.filter(
                          (m) => pricingConfigForm.monthlyRates[String(m)]?.active
                        ).length
                      }
                      /12
                    </strong>{' '}
                    active · Weekly:{' '}
                    <strong>
                      {
                        ALL_WEEKLY_CONFIG_DURATIONS.filter(
                          (w) => pricingConfigForm.weeklyRates[String(w)]?.active
                        ).length
                      }
                      /52
                    </strong>{' '}
                    active. Only the Super Admin can modify checkout pricing percentages.
                  </p>
                </div>
              ) : (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-slate-50/70 dark:bg-slate-950/60 p-4 sm:p-5 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                      Pay Once, Weekly (1–52w) &amp; Monthly (1–12m) Service Charges (Super Admin)
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      <strong>Formula:</strong> Service Charge = Original Product Price × Approved % ÷ 100
                      (calculated once on original price, never compounded monthly or weekly). Configure
                      all three checkout modes below — <strong>Pay Once</strong> (currently{' '}
                      <strong>{pricingConfigForm.payOnceRate?.percent ?? 0}%</strong>),{' '}
                      <strong>Monthly</strong>, and <strong>Weekly</strong>.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        dirtyPricingEditsRef.current = true;
                        setPricingConfigForm((prev) => applyDefaultPricingRates(prev));
                      }}
                      disabled={savingPricingConfig}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                    >
                      Reset All Rates to 0%
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dirtyPricingEditsRef.current = true;
                        setPricingConfigForm((prev) => {
                          const monthlyCurve: Record<number, number> = {
                            1: 0,
                            2: 0,
                            3: 0,
                            4: 5,
                            5: 6.5,
                            6: 8,
                            7: 10,
                            8: 11,
                            9: 12,
                            10: 13,
                            11: 14,
                            12: 15,
                          };
                          const nextMonthly = { ...prev.monthlyRates };
                          for (const m of ALL_MONTHLY_CONFIG_DURATIONS) {
                            const k = String(m);
                            nextMonthly[k] = {
                              percent: monthlyCurve[m] ?? 0,
                              active: prev.monthlyRates[k]?.active ?? true,
                            };
                          }
                          const nextWeekly = { ...prev.weeklyRates };
                          for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
                            const k = String(w);
                            const pct =
                              w <= 12
                                ? 0
                                : w <= 20
                                  ? 5
                                  : w <= 26
                                    ? 8
                                    : w <= 39
                                      ? 12
                                      : 15;
                            nextWeekly[k] = {
                              percent: pct,
                              active: prev.weeklyRates[k]?.active ?? false,
                            };
                          }
                          return {
                            ...prev,
                            payOnceRate: { percent: 0, active: true },
                            monthlyRates: nextMonthly,
                            weeklyRates: nextWeekly,
                          };
                        });
                        setConfirmPricingModalOpen(true);
                      }}
                      disabled={savingPricingConfig}
                      className="px-3 py-2 rounded-lg border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-100 dark:hover:bg-emerald-950/70 disabled:opacity-60 cursor-pointer"
                    >
                      Load Low-Friction Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmPricingModalOpen(true)}
                      disabled={savingPricingConfig}
                      className="px-4 py-2 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                    >
                      {savingPricingConfig ? 'Saving Rates...' : 'Review & Save Service Charge Rates'}
                    </button>
                  </div>
                </div>

                {/* Flexible 1-Year Instalment Policy Note + Live Sync Status */}
                <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2 text-xs text-emerald-950 dark:text-emerald-200">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <strong>Storefront Rate Modes:</strong> Updates to <strong>Pay Once</strong>,{' '}
                      <strong>Monthly (1–12 Months)</strong>, and <strong>Weekly (1–52 Weeks)</strong>{' '}
                      sync immediately to all storefront product, package, and checkout totals after saving.
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold ${
                          pricingSyncStatus === 'syncing'
                            ? 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300'
                            : pricingSyncStatus === 'error'
                              ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                              : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                        }`}
                      >
                        {pricingSyncStatus === 'syncing'
                          ? 'Syncing to all user accounts...'
                          : pricingSyncStatus === 'error'
                            ? 'Sync failed — retry Save Rates'
                            : 'Synced live across all accounts'}
                      </span>
                      {pricingSyncStatus === 'error' && (
                        <button
                          type="button"
                          disabled={savingPricingConfig}
                          onClick={() =>
                            void savePricingConfigToServer(pricingConfigForm, { showToast: true })
                          }
                          className="px-2.5 py-1 rounded-md bg-red-700 hover:bg-red-800 text-white text-[11px] font-bold disabled:opacity-60 cursor-pointer"
                        >
                          Retry Save
                        </button>
                      )}
                    </div>
                  </div>
                  {pricingSyncStatus === 'error' && pricingSyncError && (
                    <p className="text-[11px] font-semibold text-red-700 dark:text-red-300">
                      Error detail: {pricingSyncError}
                    </p>
                  )}
                </div>

                {/* Pay Once Outright Payment Rate Control */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                      Pay Once (Outright Payment) Service Charge Rate
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Applies when customers select Pay Once on products, solar packages, or cart checkout
                      (default 0%). Click &ldquo;Review &amp; Save Service Charge Rates&rdquo; to publish changes.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      htmlFor="pay-once-rate-input"
                      className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                    >
                      Pay Once %
                    </label>
                    <input
                      id="pay-once-rate-input"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      value={pricingConfigForm.payOnceRate?.percent ?? 0}
                      onChange={(e) => {
                        dirtyPricingEditsRef.current = true;
                        const raw = Number(e.target.value);
                        const safe = Number.isFinite(raw)
                          ? Math.min(100, Math.max(0, raw))
                          : 0;
                        setPricingConfigForm((prev) => ({
                          ...prev,
                          payOnceRate: {
                            percent: safe,
                            active: true,
                          },
                        }));
                      }}
                      className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-right font-mono-num text-sm font-bold"
                    />
                    <span className="font-bold text-slate-500">%</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Monthly Rates (1–12 Months) */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                          Monthly Repayment Durations (1–12 Months)
                        </h4>
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {
                            ALL_MONTHLY_CONFIG_DURATIONS.filter(
                              (m) => pricingConfigForm.monthlyRates[String(m)]?.active
                            ).length
                          }{' '}
                          / {ALL_MONTHLY_CONFIG_DURATIONS.length} Active · Pay Once:{' '}
                          {pricingConfigForm.payOnceRate?.percent ?? 0}%
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            const nextMonthlyRates = { ...pricingConfigForm.monthlyRates };
                            for (const m of ALL_MONTHLY_CONFIG_DURATIONS) {
                              const k = String(m);
                              nextMonthlyRates[k] = {
                                percent: nextMonthlyRates[k]?.percent ?? 0,
                                active: true,
                              };
                            }
                            applyImmediateDurationToggle({
                              ...pricingConfigForm,
                              monthlyRates: nextMonthlyRates,
                            });
                          }}
                          className="px-2 py-1 rounded border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold hover:bg-emerald-100 cursor-pointer"
                        >
                          Check All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextMonthlyRates = { ...pricingConfigForm.monthlyRates };
                            for (const m of ALL_MONTHLY_CONFIG_DURATIONS) {
                              const k = String(m);
                              nextMonthlyRates[k] = {
                                percent: nextMonthlyRates[k]?.percent ?? 0,
                                active: false,
                              };
                            }
                            applyImmediateDurationToggle({
                              ...pricingConfigForm,
                              monthlyRates: nextMonthlyRates,
                            });
                          }}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 cursor-pointer"
                        >
                          Uncheck All
                        </button>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {ALL_MONTHLY_CONFIG_DURATIONS.map((m) => {
                        const key = String(m);
                        const entry = pricingConfigForm.monthlyRates[key] || {
                          percent: 0,
                          active: true,
                        };
                        return (
                          <div
                            key={`m-${m}`}
                            className="py-2 flex items-center justify-between gap-3"
                          >
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(entry.active)}
                                onChange={(e) => {
                                  applyImmediateDurationToggle({
                                    ...pricingConfigForm,
                                    monthlyRates: {
                                      ...pricingConfigForm.monthlyRates,
                                      [key]: { ...entry, active: e.target.checked },
                                    },
                                  });
                                }}
                                className="w-4 h-4 accent-emerald-700 cursor-pointer"
                              />
                              <span
                                className={`font-semibold ${
                                  entry.active
                                    ? 'text-slate-800 dark:text-slate-200'
                                    : 'text-slate-400 dark:text-slate-500 line-through'
                                }`}
                              >
                                {m === 1 ? '1 Month' : `${m} Months`}
                              </span>
                            </label>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="number"
                                step="0.1"
                                min={0}
                                max={100}
                                value={entry.percent}
                                onChange={(e) => {
                                  dirtyPricingEditsRef.current = true;
                                  const raw = Number(e.target.value);
                                  const safe = Number.isFinite(raw)
                                    ? Math.min(100, Math.max(0, raw))
                                    : 0;
                                  setPricingConfigForm((prev) => ({
                                    ...prev,
                                    monthlyRates: {
                                      ...prev.monthlyRates,
                                      [key]: {
                                        ...(prev.monthlyRates[key] || entry),
                                        percent: safe,
                                      },
                                    },
                                  }));
                                }}
                                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-right font-mono-num"
                              />
                              <span className="font-bold text-slate-500">%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Weekly Rates (1–52 Weeks) */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-orange-700 dark:text-orange-400">
                          Weekly Repayment Durations (1–52 Weeks)
                        </h4>
                        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          {
                            ALL_WEEKLY_CONFIG_DURATIONS.filter(
                              (w) => pricingConfigForm.weeklyRates[String(w)]?.active
                            ).length
                          }{' '}
                          / {ALL_WEEKLY_CONFIG_DURATIONS.length} Active · Independent of Monthly
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            const nextWeeklyRates = { ...pricingConfigForm.weeklyRates };
                            for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
                              const k = String(w);
                              nextWeeklyRates[k] = {
                                percent: nextWeeklyRates[k]?.percent ?? 0,
                                active: true,
                              };
                            }
                            applyImmediateDurationToggle({
                              ...pricingConfigForm,
                              weeklyRates: nextWeeklyRates,
                            });
                          }}
                          className="px-2 py-1 rounded border border-orange-600/40 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 font-bold hover:bg-orange-100 cursor-pointer"
                        >
                          Check All (1–52w)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const presetSet = new Set<number>(APPROVED_WEEKLY_DURATIONS);
                            const nextWeeklyRates = { ...pricingConfigForm.weeklyRates };
                            for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
                              const k = String(w);
                              nextWeeklyRates[k] = {
                                percent: nextWeeklyRates[k]?.percent ?? 0,
                                active: presetSet.has(w),
                              };
                            }
                            applyImmediateDurationToggle({
                              ...pricingConfigForm,
                              weeklyRates: nextWeeklyRates,
                            });
                          }}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 cursor-pointer"
                        >
                          Presets
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextWeeklyRates = { ...pricingConfigForm.weeklyRates };
                            for (const w of ALL_WEEKLY_CONFIG_DURATIONS) {
                              const k = String(w);
                              nextWeeklyRates[k] = {
                                percent: nextWeeklyRates[k]?.percent ?? 0,
                                active: false,
                              };
                            }
                            applyImmediateDurationToggle({
                              ...pricingConfigForm,
                              weeklyRates: nextWeeklyRates,
                            });
                          }}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 cursor-pointer"
                        >
                          Uncheck All
                        </button>
                      </div>
                    </div>
                    <div className="max-h-[480px] overflow-y-auto pr-1 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {ALL_WEEKLY_CONFIG_DURATIONS.map((w) => {
                        const key = String(w);
                        const entry = pricingConfigForm.weeklyRates[key] || {
                          percent: 0,
                          active: false,
                        };
                        return (
                          <div
                            key={`w-${w}`}
                            className="py-2 flex items-center justify-between gap-3"
                          >
                            <label className="flex items-center gap-2 min-w-0 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(entry.active)}
                                onChange={(e) => {
                                  applyImmediateDurationToggle({
                                    ...pricingConfigForm,
                                    weeklyRates: {
                                      ...pricingConfigForm.weeklyRates,
                                      [key]: { ...entry, active: e.target.checked },
                                    },
                                  });
                                }}
                                className="w-4 h-4 accent-orange-600 cursor-pointer"
                              />
                              <span
                                className={`font-semibold ${
                                  entry.active
                                    ? 'text-slate-800 dark:text-slate-200'
                                    : 'text-slate-400 dark:text-slate-500 line-through'
                                }`}
                              >
                                {w === 1 ? '1 Week' : `${w} Weeks`}
                              </span>
                            </label>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <input
                                type="number"
                                step="0.1"
                                min={0}
                                max={100}
                                value={entry.percent}
                                onChange={(e) => {
                                  dirtyPricingEditsRef.current = true;
                                  const raw = Number(e.target.value);
                                  const safe = Number.isFinite(raw)
                                    ? Math.min(100, Math.max(0, raw))
                                    : 0;
                                  setPricingConfigForm((prev) => ({
                                    ...prev,
                                    weeklyRates: {
                                      ...prev.weeklyRates,
                                      [key]: {
                                        ...(prev.weeklyRates[key] || entry),
                                        percent: safe,
                                      },
                                    },
                                  }));
                                }}
                                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-right font-mono-num"
                              />
                              <span className="font-bold text-slate-500">%</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Confirmation Dialog (if user clicked Review & Save) */}
                {confirmPricingModalOpen && (
                  <div className="rounded-xl border-2 border-emerald-600 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs shadow-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-sm text-slate-900 dark:text-white">
                          Confirm New Duration-Based Service Charge Rates
                        </h4>
                        <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                          Only future orders placed after confirmation will use these rates. All existing
                          orders remain locked to their saved pricing snapshots.
                        </p>
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 font-mono-num text-[11px] text-slate-700 dark:text-slate-200">
                      {formatPricingDiffSummary(
                        normalizePricingConfig(storeSettings.instalmentPricingConfig),
                        normalizePricingConfig(pricingConfigForm)
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={savingPricingConfig}
                        onClick={() => void handleConfirmSavePricingConfig()}
                        className="px-4 py-2 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                      >
                        {savingPricingConfig ? 'Saving...' : 'Confirm & Save Rates'}
                      </button>
                      <button
                        type="button"
                        disabled={savingPricingConfig}
                        onClick={() => setConfirmPricingModalOpen(false)}
                        className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Minimum Cart Eligibility + Allowed Monthly Checkout Options */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs pt-1">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Min Cart Value for Individual Product Instalment (₦)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={5000}
                      value={settingsForm.minProductInstalmentNgn ?? 100000}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          minProductInstalmentNgn: Number(e.target.value),
                        })
                      }
                      className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                    />
                  </div>
                  <div className="flex flex-col justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5">
                    <span className="font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Synced Storefront Checkout Durations (Controlled Above):
                    </span>
                    {(() => {
                      const activeMonthly = ALL_MONTHLY_CONFIG_DURATIONS.filter(
                        (m) => pricingConfigForm.monthlyRates[String(m)]?.active
                      );
                      const activeWeekly = ALL_WEEKLY_CONFIG_DURATIONS.filter(
                        (w) => pricingConfigForm.weeklyRates[String(w)]?.active
                      );
                      return (
                        <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 leading-relaxed">
                          Monthly:{' '}
                          <span className="text-emerald-700 dark:text-emerald-400 font-bold">
                            {activeMonthly.length > 0
                              ? activeMonthly.map((m) => `${m}m`).join(', ')
                              : 'None active (Pay Once only)'}
                          </span>{' '}
                          · Weekly:{' '}
                          <span className="text-orange-700 dark:text-orange-400 font-bold">
                            {activeWeekly.length}/52 active
                          </span>
                        </p>
                      );
                    })()}
                  </div>
                </div>

                {/* Live Interactive Repayment Preview Calculator */}
                {(() => {
                  const previewCalc = computeAuthoritativeInstalmentPricing({
                    originalPriceNgn: pricingPreviewPriceNgn,
                    paymentFrequency: pricingPreviewFreq,
                    durationCount: pricingPreviewDuration,
                    pricingConfig: pricingConfigForm,
                  });
                  const schedSum = previewCalc.schedule.reduce((acc, s) => acc + s.amountNgn, 0);
                  return (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="font-bold text-slate-900 dark:text-white">
                          Live Repayment Preview Calculator (Using Current Draft Rates Above)
                        </h4>
                        <span className="font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                          Schedule Sum Check: {formatNgn(schedSum)} === {formatNgn(previewCalc.totalPayableNgn)}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Test Product Price (₦)
                          </label>
                          <input
                            type="number"
                            min={1000}
                            step={5000}
                            value={pricingPreviewPriceNgn}
                            onChange={(e) =>
                              setPricingPreviewPriceNgn(Math.max(0, Number(e.target.value) || 0))
                            }
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num"
                          />
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Plan Frequency
                          </label>
                          <select
                            value={pricingPreviewFreq}
                            onChange={(e) => {
                              const freq = e.target.value as InstalmentFrequency;
                              setPricingPreviewFreq(freq);
                              setPricingPreviewDuration(freq === 'weekly' ? 8 : freq === 'monthly' ? 3 : 1);
                            }}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          >
                            <option value="full">
                              Pay Once ({pricingConfigForm.payOnceRate?.percent ?? 0}%)
                            </option>
                            <option value="monthly">Monthly Plan</option>
                            <option value="weekly">Weekly Plan</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Duration
                          </label>
                          {pricingPreviewFreq === 'full' ? (
                            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                              Pay Once (1 Payment)
                            </div>
                          ) : (
                            <select
                              value={pricingPreviewDuration}
                              onChange={(e) => setPricingPreviewDuration(Number(e.target.value))}
                              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              {(pricingPreviewFreq === 'weekly'
                                ? ALL_WEEKLY_CONFIG_DURATIONS
                                : ALL_MONTHLY_CONFIG_DURATIONS
                              ).map((d) => (
                                <option key={d} value={d}>
                                  {d}{' '}
                                  {pricingPreviewFreq === 'weekly'
                                    ? d === 1
                                      ? 'Week'
                                      : 'Weeks'
                                    : d === 1
                                      ? 'Month'
                                      : 'Months'}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-1 font-mono-num">
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5">
                          <span className="block text-[10px] text-slate-500">Original Price</span>
                          <strong className="text-slate-900 dark:text-white">
                            {formatNgn(previewCalc.originalProductPriceNgn)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5">
                          <span className="block text-[10px] text-slate-500">Approved %</span>
                          <strong className="text-slate-900 dark:text-white">
                            {previewCalc.approvedServiceChargePercent}%
                          </strong>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5">
                          <span className="block text-[10px] text-slate-500">Service Charge</span>
                          <strong className="text-orange-700 dark:text-orange-400">
                            {formatNgn(previewCalc.serviceChargeNgn)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5">
                          <span className="block text-[10px] text-slate-500">Total Repayment</span>
                          <strong className="text-emerald-700 dark:text-emerald-400">
                            {formatNgn(previewCalc.totalPayableNgn)}
                          </strong>
                        </div>
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5">
                          <span className="block text-[10px] text-slate-500">
                            Per {pricingPreviewFreq === 'weekly' ? 'Week' : pricingPreviewFreq === 'monthly' ? 'Month' : 'Payment'}
                          </span>
                          <strong className="text-slate-900 dark:text-white">
                            {formatNgn(previewCalc.perInstalmentNgn)}
                            {previewCalc.finalInstalmentNgn !== previewCalc.perInstalmentNgn
                              ? ` (final: ${formatNgn(previewCalc.finalInstalmentNgn)})`
                              : ''}
                          </strong>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Service Charge Rate Audit Log History */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5 text-xs">
                  <h4 className="font-bold text-slate-900 dark:text-white">
                    Service Charge Rate Change Audit Log ({pricingAuditLogs.length})
                  </h4>
                  {pricingAuditLogs.length === 0 ? (
                    <p className="text-slate-500 dark:text-slate-400">
                      No pricing rate edits recorded yet. All durations remain at safe 0% default until approved.
                    </p>
                  ) : (
                    <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                      {pricingAuditLogs.slice(0, 20).map((entry: PricingRateAuditLog) => (
                        <div key={entry.id} className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <div>
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {entry.changeSummary}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              By {entry.actorEmail} ({entry.actorRole})
                            </p>
                          </div>
                          <span className="text-[11px] font-mono-num text-slate-500 shrink-0">
                            {entry.createdAt ? String(entry.createdAt).slice(0, 19).replace('T', ' ') : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              )}

              {/* Automated Due & Overdue Payment Reminders */}
              <div className="rounded-xl border border-orange-200 dark:border-orange-900/60 bg-orange-50/40 dark:bg-orange-950/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <BellRing className="w-4 h-4 text-orange-600 dark:text-orange-400" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Automated Payment Reminders
                    </h3>
                  </div>
                  <button
                    type="button"
                    disabled={sendingReminders}
                    onClick={() => void handleSendDuePaymentReminders(false)}
                    className="px-3 py-1.5 rounded-lg bg-orange-600 text-white text-xs font-bold hover:bg-orange-700 disabled:opacity-50 cursor-pointer"
                  >
                    {sendingReminders ? 'Sending...' : 'Send Due Reminders Now'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs items-end">
                  <label className="sm:col-span-2 flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.autoPaymentReminders !== false}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, autoPaymentReminders: e.target.checked })
                      }
                      className="w-4 h-4 accent-emerald-700"
                    />
                    Auto-send payment reminder when due date is near or overdue
                  </label>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Remind Days Before Due Date
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={settingsForm.reminderDaysBeforeDue ?? 3}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          reminderDaysBeforeDue: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                    />
                  </div>
                </div>

                <div className="text-xs">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Reminder Message Template (tokens: {'{customerName}'}, {'{amount}'}, {'{orderNumber}'}, {'{dueDate}'})
                  </label>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={
                      settingsForm.paymentReminderTemplate ??
                      DEFAULT_STORE_SETTINGS.paymentReminderTemplate ??
                      ''
                    }
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, paymentReminderTemplate: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                  />
                </div>
              </div>

              {/* Automated Customer WhatsApp Welcome Settings (Super Admin Only) */}
              {isSuperAdmin && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <MessageCircle className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                        Automated Customer WhatsApp Welcome Settings
                      </h3>
                    </div>
                    <span
                      className={`text-[11px] font-bold ${
                        gatewayConfig.whatsappConfigured
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {gatewayConfig.whatsappConfigured
                        ? 'External WhatsApp API Secret Active'
                        : 'Log Fallback Active (Configure WHATSAPP_PROVIDER_TOKEN / TERMII_API_KEY / WHATSAPP_WEBHOOK_URL in Secrets)'}
                    </span>
                  </div>

                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settingsForm.autoWhatsAppWelcome !== false}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          autoWhatsAppWelcome: e.target.checked,
                        })
                      }
                      className="w-4 h-4 accent-emerald-700"
                    />
                    Automatically trigger WhatsApp welcome message when a new customer creates an account
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        External WhatsApp API Provider
                      </label>
                      <select
                        value={settingsForm.whatsAppProvider || 'meta_cloud'}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            whatsAppProvider: e.target.value as StoreSetting['whatsAppProvider'],
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                      >
                        <option value="meta_cloud">Meta WhatsApp Cloud API</option>
                        <option value="termii">Termii WhatsApp API</option>
                        <option value="webhook">Custom HTTPS Webhook</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Meta Phone Number ID (Optional)
                      </label>
                      <input
                        value={settingsForm.whatsAppPhoneNumberId || ''}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            whatsAppPhoneNumberId: e.target.value,
                          })
                        }
                        placeholder="e.g. 123456789012345"
                        maxLength={80}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Sender ID / Display Name
                      </label>
                      <input
                        value={settingsForm.whatsAppSenderId || ''}
                        onChange={(e) =>
                          setSettingsForm({
                            ...settingsForm,
                            whatsAppSenderId: e.target.value,
                          })
                        }
                        placeholder="OFFNOT ENERGY"
                        maxLength={80}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                      />
                    </div>
                  </div>

                  <div className="text-xs">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Welcome Message Template (tokens: {'{{name}}'}, {'{{phone}}'})
                    </label>
                    <textarea
                      rows={3}
                      maxLength={1500}
                      value={
                        settingsForm.whatsAppWelcomeTemplate ??
                        DEFAULT_STORE_SETTINGS.whatsAppWelcomeTemplate ??
                        ''
                      }
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          whatsAppWelcomeTemplate: e.target.value,
                        })
                      }
                      className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>

                  <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 flex flex-col sm:flex-row sm:items-center gap-2.5 text-xs">
                    <input
                      type="tel"
                      value={testWhatsAppPhone}
                      onChange={(e) => setTestWhatsAppPhone(e.target.value)}
                      placeholder="Test recipient WhatsApp (e.g. 08031234567)"
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                    />
                    <button
                      type="button"
                      disabled={testingWhatsApp}
                      onClick={async () => {
                        if (!user || testingWhatsApp) return;
                        const cleaned = testWhatsAppPhone.trim();
                        if (cleaned.replace(/\D/g, '').length < 10) {
                          showError('Enter a valid 10–15 digit WhatsApp number for the test message.');
                          return;
                        }
                        setTestingWhatsApp(true);
                        setErrorMsg('');
                        try {
                          const idToken = await user.getAccessToken();
                          const res = await fetch('/api/notifications/whatsapp-welcome', {
                            method: 'POST',
                            headers: {
                              'Content-Type': 'application/json',
                              Authorization: `Bearer ${idToken}`,
                            },
                            body: JSON.stringify({
                              phone: cleaned,
                              customerName: user.displayName || 'Test Customer',
                              isTest: true,
                              overrideConfig: {
                                autoWhatsAppWelcome: settingsForm.autoWhatsAppWelcome !== false,
                                whatsAppProvider: settingsForm.whatsAppProvider || 'meta_cloud',
                                whatsAppPhoneNumberId: (settingsForm.whatsAppPhoneNumberId || '').trim(),
                                whatsAppSenderId: (settingsForm.whatsAppSenderId || '').trim(),
                                whatsAppWelcomeTemplate: (settingsForm.whatsAppWelcomeTemplate || '').trim(),
                              },
                            }),
                          });
                          const data = (await res.json()) as {
                            delivered?: boolean;
                            status?: string;
                            message?: string;
                            note?: string;
                          };
                          if (!res.ok) {
                            showError(data.note || data.message || 'WhatsApp test dispatch failed.');
                            return;
                          }
                          if (data.delivered) {
                            showNotice(`WhatsApp welcome delivered to ${cleaned}: "${data.message || ''}"`);
                          } else {
                            showNotice(
                              `Preview generated (${data.status || 'LOGGED'}): ${
                                data.note || 'Configure server WhatsApp secrets to send live.'
                              }`
                            );
                          }
                        } catch (err) {
                          showError(err instanceof Error ? err.message : 'Unable to send test WhatsApp.');
                        } finally {
                          setTestingWhatsApp(false);
                        }
                      }}
                      className="px-4 py-2 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer shrink-0"
                    >
                      {testingWhatsApp ? 'Testing...' : 'Send Test Welcome'}
                    </button>
                  </div>
                </div>
              )}

              {/* Editable Business Contacts & Identity */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Company Contacts &amp; Support Details (Reflected Live Across Website)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Support Phone Number
                    </label>
                    <input
                      value={settingsForm.supportPhone || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, supportPhone: e.target.value })
                      }
                      placeholder="07047053453"
                      maxLength={40}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      WhatsApp Number (Country Code)
                    </label>
                    <input
                      value={settingsForm.supportWhatsApp || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, supportWhatsApp: e.target.value })
                      }
                      placeholder="2347047053453"
                      maxLength={40}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Support Email
                    </label>
                    <input
                      type="email"
                      value={settingsForm.supportEmail || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, supportEmail: e.target.value })
                      }
                      placeholder="offnotenergy@gmail.com"
                      maxLength={160}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Brand Tagline
                    </label>
                    <input
                      value={settingsForm.companyTagline || ''}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, companyTagline: e.target.value })
                      }
                      placeholder="Clean Energy, Stronger Tomorrow"
                      maxLength={200}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white text-sm"
                    />
                  </div>
                </div>
              </div>

              {/* Dynamic Social Media Handles Manager */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Share2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Social Media Handles &amp; Links
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const current = settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS;
                      if (current.length >= 10) return;
                      const next: SocialLinkConfig = {
                        id: `social_${Date.now()}`,
                        platform: 'youtube',
                        label: 'YouTube',
                        handle: '@offnotenergy',
                        url: 'https://',
                        enabled: true,
                      };
                      setSettingsForm({ ...settingsForm, socialLinks: [...current, next] });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-700 dark:text-emerald-400 text-xs font-bold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Social Handle
                  </button>
                </div>

                <div className="space-y-2.5 text-xs">
                  {(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS).map((soc, idx) => (
                    <div
                      key={soc.id}
                      className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5"
                    >
                      <select
                        value={soc.platform}
                        onChange={(e) => {
                          const list = [...(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS)];
                          list[idx] = {
                            ...list[idx],
                            platform: e.target.value as SocialLinkConfig['platform'],
                          };
                          setSettingsForm({ ...settingsForm, socialLinks: list });
                        }}
                        className="md:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-semibold"
                      >
                        <option value="facebook">Facebook</option>
                        <option value="instagram">Instagram</option>
                        <option value="tiktok">TikTok</option>
                        <option value="linkedin">LinkedIn</option>
                        <option value="twitter">X / Twitter</option>
                        <option value="youtube">YouTube</option>
                      </select>
                      <input
                        value={soc.label}
                        onChange={(e) => {
                          const list = [...(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS)];
                          list[idx] = { ...list[idx], label: e.target.value };
                          setSettingsForm({ ...settingsForm, socialLinks: list });
                        }}
                        placeholder="Label"
                        maxLength={40}
                        className="md:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                      <input
                        value={soc.handle}
                        onChange={(e) => {
                          const list = [...(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS)];
                          list[idx] = { ...list[idx], handle: e.target.value };
                          setSettingsForm({ ...settingsForm, socialLinks: list });
                        }}
                        placeholder="@handle"
                        maxLength={80}
                        className="md:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                      <input
                        value={soc.url}
                        onChange={(e) => {
                          const list = [...(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS)];
                          list[idx] = { ...list[idx], url: e.target.value };
                          setSettingsForm({ ...settingsForm, socialLinks: list });
                        }}
                        placeholder="https://..."
                        maxLength={300}
                        className="md:col-span-4 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                      <div className="md:col-span-2 flex items-center justify-end gap-2">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={soc.enabled}
                            onChange={(e) => {
                              const list = [...(settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS)];
                              list[idx] = { ...list[idx], enabled: e.target.checked };
                              setSettingsForm({ ...settingsForm, socialLinks: list });
                            }}
                            className="accent-emerald-700"
                          />
                          <span>Show</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const list = (settingsForm.socialLinks || DEFAULT_SOCIAL_LINKS).filter(
                              (_, i) => i !== idx
                            );
                            setSettingsForm({ ...settingsForm, socialLinks: list });
                          }}
                          className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          aria-label="Delete Social Handle"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Dynamic Branches Manager (Add / Edit / Delete Branches) */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Company Branches ({(settingsForm.branches || DEFAULT_BRANCHES).length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const current = settingsForm.branches || DEFAULT_BRANCHES;
                      if (current.length >= 25) return;
                      const nextBranch: StoreBranch = {
                        id: `branch_${Date.now()}`,
                        name: `New Branch ${current.length + 1}`,
                        label: `Branch Office · Branch ${current.length + 1}`,
                        address: '',
                        phone: settingsForm.supportPhone || '07047053453',
                        hours: 'Mon – Sat · 8:00 AM – 6:00 PM',
                        isHeadOffice: false,
                      };
                      setSettingsForm({ ...settingsForm, branches: [...current, nextBranch] });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add New Branch
                  </button>
                </div>

                <div className="space-y-3 text-xs">
                  {(settingsForm.branches || DEFAULT_BRANCHES).map((br, idx) => (
                    <div
                      key={br.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-200">
                          Branch #{idx + 1}: {br.name || 'Unnamed Branch'}
                        </span>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold">
                            <input
                              type="checkbox"
                              checked={Boolean(br.isHeadOffice)}
                              onChange={(e) => {
                                const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                                list[idx] = { ...list[idx], isHeadOffice: e.target.checked };
                                setSettingsForm({ ...settingsForm, branches: list });
                              }}
                              className="accent-emerald-700"
                            />
                            Head Office
                          </label>
                          <button
                            type="button"
                            disabled={(settingsForm.branches || DEFAULT_BRANCHES).length <= 1}
                            onClick={() => {
                              const list = (settingsForm.branches || DEFAULT_BRANCHES).filter(
                                (_, i) => i !== idx
                              );
                              setSettingsForm({ ...settingsForm, branches: list });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete Branch
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                        <input
                          value={br.name}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            list[idx] = { ...list[idx], name: e.target.value };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Branch Name (e.g. Dugbe Branch)"
                          maxLength={80}
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                        <input
                          value={br.label}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            list[idx] = { ...list[idx], label: e.target.value };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Display Title (e.g. Head Office · Dugbe)"
                          maxLength={120}
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                        <input
                          value={br.phone}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            list[idx] = { ...list[idx], phone: e.target.value };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Branch Phone"
                          maxLength={40}
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono-num"
                        />
                        <input
                          value={br.hours || ''}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            list[idx] = { ...list[idx], hours: e.target.value };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Opening Hours"
                          maxLength={80}
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                        <input
                          value={br.address}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            list[idx] = { ...list[idx], address: e.target.value };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Full Street Address"
                          maxLength={240}
                          className="sm:col-span-2 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                        <input
                          type="number"
                          step="any"
                          value={br.lat ?? ''}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            const v = e.target.value;
                            list[idx] = {
                              ...list[idx],
                              lat: v === '' ? undefined : Number(v),
                            };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Latitude (optional)"
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono-num"
                        />
                        <input
                          type="number"
                          step="any"
                          value={br.lng ?? ''}
                          onChange={(e) => {
                            const list = [...(settingsForm.branches || DEFAULT_BRANCHES)];
                            const v = e.target.value;
                            list[idx] = {
                              ...list[idx],
                              lng: v === '' ? undefined : Number(v),
                            };
                            setSettingsForm({ ...settingsForm, branches: list });
                          }}
                          placeholder="Longitude (optional)"
                          className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono-num"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Instalment Terms
                  </label>
                  <textarea
                    rows={4}
                    value={settingsForm.instalmentTerms}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, instalmentTerms: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Warranty Policy
                  </label>
                  <textarea
                    rows={4}
                    value={settingsForm.warrantyPolicy}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, warrantyPolicy: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Return Policy
                  </label>
                  <textarea
                    rows={3}
                    value={settingsForm.returnPolicy}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, returnPolicy: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Privacy Policy
                  </label>
                  <textarea
                    rows={3}
                    value={settingsForm.privacyPolicy}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, privacyPolicy: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Terms &amp; Conditions
                  </label>
                  <textarea
                    rows={3}
                    value={settingsForm.termsAndConditions}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, termsAndConditions: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Customer Refund Reasons List (one reason per line)
                  </label>
                  <textarea
                    rows={4}
                    value={(settingsForm.refundReasons && settingsForm.refundReasons.length > 0
                      ? settingsForm.refundReasons
                      : DEFAULT_REFUND_REASONS
                    ).join('\n')}
                    onChange={(e) =>
                      setSettingsForm({
                        ...settingsForm,
                        refundReasons: e.target.value
                          .split('\n')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    FCCPC-Aligned Refund Policy Summary
                  </label>
                  <textarea
                    rows={4}
                    value={settingsForm.refundPolicySummary ?? DEFAULT_REFUND_POLICY_SUMMARY}
                    onChange={(e) =>
                      setSettingsForm({ ...settingsForm, refundPolicySummary: e.target.value })
                    }
                    className="w-full px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="px-6 py-3 rounded-xl bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {savingSettings ? 'Saving Configuration...' : 'Save Store Configuration'}
              </button>
            </form>
          )}

          {isSuperAdmin && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Database className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                      Database Schema Setup (Supabase SQL Editor)
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Supabase&apos;s web SQL Editor rejects single queries over ~64 KB. Run{' '}
                      <strong>Parts 1–3</strong> below in exact order (each under 33 KB) to keep all
                      tables, RLS security policies, and Paystack RPCs up to date.
                    </p>
                  </div>
                  <span
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold shrink-0 ${
                      supabaseSchemaReady
                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300'
                        : 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {supabaseSchemaReady ? 'PostgreSQL Schema Active' : 'Schema Setup Needed'}
                  </span>
                </div>

                {/* Size-safe SQL Editor Parts (Each strictly < 33 KB) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Step-by-Step Supabase SQL Editor Parts (Each &lt; 33 KB — Never Exceeds Size Limit)
                    </p>
                    <span className="text-[11px] font-semibold text-slate-500">
                      Run in exact order: 1 → 2 → 3
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {sqlEditorBatches.map((batch) => {
                      const isCopied = copiedSqlBatches.includes(batch.label);
                      const isActive = activeSqlBatchLabel === batch.label;
                      return (
                        <button
                          key={batch.label}
                          type="button"
                          onClick={async () => {
                            setActiveSqlBatchLabel(batch.label);
                            setGeneratedSchemaSql(batch.sql);
                            setCopiedSqlBatches((prev) =>
                              prev.includes(batch.label) ? prev : [...prev, batch.label]
                            );
                            try {
                              await navigator.clipboard.writeText(batch.sql);
                              showNotice(
                                `Copied ${batch.label} (${(batch.bytes / 1024).toFixed(1)} KB). Paste & Run in Supabase SQL Editor!`
                              );
                            } catch {
                              showNotice(
                                `${batch.label} loaded in preview below. Copy and Run in Supabase SQL Editor.`
                              );
                            }
                          }}
                          className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                            isActive
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40'
                              : isCopied
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                                : 'border-slate-200 dark:border-slate-800 hover:border-sky-400 bg-slate-50/70 dark:bg-slate-950/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">
                              {batch.label}
                            </span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
                              {(batch.bytes / 1024).toFixed(1)} KB
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                            {batch.description}
                          </p>
                          <span className="inline-flex items-center gap-1 mt-1.5 text-[11px] font-bold text-sky-700 dark:text-sky-400">
                            {isCopied ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                                Copied (Click to copy again)
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                Copy &amp; Preview SQL
                              </>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {generatedSchemaSql && (
                  <div className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <span>
                        {activeSqlBatchLabel
                          ? `${activeSqlBatchLabel} (${(generatedSchemaSql.length / 1024).toFixed(1)} KB — Safe for Supabase SQL Editor)`
                          : `Generated PostgreSQL SQL Preview (${(generatedSchemaSql.length / 1024).toFixed(1)} KB)`}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(generatedSchemaSql);
                            showNotice('SQL copied to clipboard!');
                          } catch {
                            showError('Select the text inside the SQL box and press Ctrl+C / Cmd+C.');
                          }
                        }}
                        className="text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        Copy Again
                      </button>
                    </div>
                    <textarea
                      readOnly
                      rows={8}
                      value={generatedSchemaSql}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-950 text-emerald-300 font-mono text-[11px]"
                    />
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Database className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                      Export Application Data Backup (JSON)
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                      Downloads an application-level JSON snapshot of customer profiles, customers
                      CRM, registration attributions, saved addresses, staff accounts, orders,
                      instalments, payments, deliveries, installation bookings, catalog, launch logs,
                      and store settings (secrets/OTP hashes excluded). For full database &amp; media
                      recovery, keep regular Supabase PostgreSQL backups and Storage archives.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={exportingBackup}
                    onClick={async () => {
                      if (exportingBackup) return;
                      setExportingBackup(true);
                      setErrorMsg('');
                      try {
                        if (supabase && supabaseSchemaReady) {
                          const sbClient = supabase;
                          const readTable = async (tableName: string, selectCols = '*') => {
                            const { data, error: tblErr } = await sbClient
                              .from(tableName)
                              .select(selectCols);
                            if (tblErr) return [];
                            return data || [];
                          };

                          const [
                            profilesData,
                            customersData,
                            customerAttributionsData,
                            activationSummaryData,
                            savedAddressesData,
                            staffData,
                            rolePermData,
                            categoriesData,
                            productsData,
                            inventoryData,
                            packagesData,
                            ordersData,
                            orderItemsData,
                            instalmentPlansData,
                            instalmentPaymentsData,
                            paymentsData,
                            deliveriesData,
                            installationsData,
                            refundsData,
                            notificationsData,
                            launchJobsData,
                            launchAuditsData,
                            reviewsData,
                            inquiriesData,
                            bannersData,
                            featuredData,
                            flashSalesData,
                            auditLogsData,
                            settingsData,
                          ] = await Promise.all([
                            readTable('profiles'),
                            readTable('customers'),
                            readTable('customer_registration_attributions'),
                            readTable(
                              'customer_activation_tokens',
                              'id,profile_id,phone_normalized,expires_at,attempts,max_attempts,consumed_at,created_by_staff_id,created_at'
                            ),
                            readTable('saved_addresses'),
                            readTable('admin_users'),
                            readTable('role_permissions'),
                            readTable('product_categories'),
                            readTable('products'),
                            readTable('inventory'),
                            readTable('solar_packages'),
                            readTable('orders'),
                            readTable('order_items'),
                            readTable('instalment_plans'),
                            readTable('instalment_payments'),
                            readTable('payment_transactions'),
                            readTable('delivery_records'),
                            readTable('installation_bookings'),
                            readTable('refund_requests'),
                            readTable('notifications'),
                            readTable('launch_notification_jobs'),
                            readTable('launch_audit_logs'),
                            readTable('reviews'),
                            readTable('inquiries'),
                            readTable('banners'),
                            readTable('featured_sections'),
                            readTable('flash_sales'),
                            readTable('audit_logs'),
                            readTable('store_settings'),
                          ]);

                          const backupPayload = {
                            source: 'supabase_postgresql',
                            backupScope: 'application_json_only',
                            scopeNotice:
                              'Application-level JSON export via Supabase API (excludes auth credentials, OTP hashes, and Storage object binaries).',
                            exportedAt: new Date().toISOString(),
                            exportedBy: user.email || user.uid,
                            profiles: profilesData,
                            customers: customersData,
                            customerRegistrationAttributions: customerAttributionsData,
                            customerActivationSummaries: activationSummaryData,
                            savedAddresses: savedAddressesData,
                            staff: staffData,
                            rolePermissions: rolePermData,
                            productCategories: categoriesData,
                            products: productsData,
                            inventory: inventoryData,
                            packages: packagesData,
                            orders: ordersData,
                            orderItems: orderItemsData,
                            instalmentPlans: instalmentPlansData,
                            instalmentPayments: instalmentPaymentsData,
                            payments: paymentsData,
                            deliveries: deliveriesData,
                            installationBookings: installationsData,
                            refunds: refundsData,
                            notifications: notificationsData,
                            launchNotificationJobs: launchJobsData,
                            launchAuditLogs: launchAuditsData,
                            reviews: reviewsData,
                            inquiries: inquiriesData,
                            banners: bannersData,
                            featuredSections: featuredData,
                            flashSales: flashSalesData,
                            auditLogs: auditLogsData,
                            settings: settingsData,
                          };

                          const blob = new Blob([JSON.stringify(backupPayload, null, 2)], {
                            type: 'application/json;charset=utf-8;',
                          });
                          const url = URL.createObjectURL(blob);
                          const anchor = document.createElement('a');
                          const dateTag = new Date().toISOString().slice(0, 10);
                          anchor.href = url;
                          anchor.download = `offnot-supabase-backup-${dateTag}.json`;
                          document.body.appendChild(anchor);
                          anchor.click();
                          document.body.removeChild(anchor);
                          URL.revokeObjectURL(url);

                          showNotice(
                            `Exported ${profilesData.length} profiles, ${customersData.length} customers, ${customerAttributionsData.length} attribution rows, ${ordersData.length} orders, and ${paymentsData.length} payment records.`
                          );
                          return;
                        }

                        throw new Error(
                          'Supabase database tables are not initialized yet. Run Parts 1–5 from Database Schema Setup above first.'
                        );
                      } catch (err) {
                        showError(
                          err instanceof Error
                            ? err.message
                            : 'Unable to export backup right now.'
                        );
                      } finally {
                        setExportingBackup(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-emerald-700 text-white text-xs font-bold hover:bg-slate-800 dark:hover:bg-emerald-800 disabled:opacity-60 shrink-0 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    {exportingBackup ? 'Exporting Backup...' : 'Download Application Backup (.json)'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'migrations' && isSuperAdmin && <DatabaseMigrationsPanel />}
          </main>
        </div>
      </div>

      {/* MODALS */}
      {/* Product Editor Modal */}
      {showProductModal && editingProduct && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            ref={productEditorFormRef}
            onSubmit={async (e) => {
              e.preventDefault();
              if (savingProduct) return;
              setProductModalError('');
              const safeName = editingProduct.name.trim().slice(0, 160);
              const safeModel = editingProduct.model.trim().slice(0, 100);
              const safeSpecs = editingProduct.specs.trim().slice(0, 2000);
              const safeDesc = editingProduct.description.trim().slice(0, 2000);
              if (!safeName || !safeModel || !safeSpecs || !safeDesc) {
                const msg = 'Product name, model code, specifications, and description are required.';
                setProductModalError(msg);
                showError(msg);
                return;
              }
              setSavingProduct(true);
              try {
                assertWritableDb();
                if (!supabase) throw new Error('Supabase client is not configured.');
                const retailPrice = Math.max(0, Math.round(Number(editingProduct.priceNgn) || 0));
                const instPrice = Math.max(
                  0,
                  Math.round(Number(editingProduct.installerPriceNgn ?? retailPrice) || 0)
                );
                const stockQty = Math.max(0, Math.round(Number(editingProduct.stock) || 0));
                const lowThresh = Math.max(
                  0,
                  Math.round(Number(editingProduct.lowStockThreshold ?? 3) || 0)
                );
                const normalizedGallery = normalizeGalleryImageList(
                  editingProduct.imageUrl,
                  editingProduct.galleryImages
                );
                const safeImage = normalizedGallery[0] || '';
                const safeWarranty = (editingProduct.warranty || '').trim().slice(0, 200);
                const monthlyMarkup =
                  typeof editingProduct.monthlyMarkupPercent === 'number' &&
                  Number.isFinite(editingProduct.monthlyMarkupPercent)
                    ? Math.min(50, Math.max(0, editingProduct.monthlyMarkupPercent))
                    : null;

                if (canProposeCatalogUpdates) {
                  const cleanReason = productProposalReason.trim();
                  if (cleanReason.length < 3) {
                    const msg = 'Please enter a clear reason for this product or price change proposal.';
                    setProductModalError(msg);
                    showError(msg);
                    setSavingProduct(false);
                    return;
                  }
                  const token = await user.getAccessToken();
                  if (!token) throw new Error('Session expired.');
                  const propRes = await fetch('/api/staff/product-change-requests', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                      productId: editingProduct.id,
                      reason: cleanReason,
                      proposed: {
                        name: safeName,
                        model: safeModel,
                        category: editingProduct.category,
                        description: safeDesc,
                        specs: safeSpecs,
                        priceNgn: retailPrice,
                        installerPriceNgn: instPrice,
                        stock: stockQty,
                        lowStockThreshold: lowThresh,
                        warranty: safeWarranty,
                        allowInstalment: editingProduct.allowInstalment !== false,
                        requiresInstallation: Boolean(editingProduct.requiresInstallation),
                        isBestSeller: Boolean(editingProduct.isBestSeller),
                        isPublished: Boolean(editingProduct.isPublished),
                        ...(safeImage ? { imageUrl: safeImage } : {}),
                        ...(normalizedGallery.length > 0 ? { galleryImages: normalizedGallery } : {}),
                      },
                    }),
                  });
                  const propJson = (await propRes.json().catch(() => ({}))) as {
                    ok?: boolean;
                    message?: string;
                  };
                  if (!propRes.ok || !propJson.ok) {
                    throw new Error(propJson.message || 'Unable to submit product change request.');
                  }
                  showNotice(
                    `Submitted update proposal for ${safeName} to Management for approval.`
                  );
                  setProductProposalReason('');
                  setProductPhotoUrlDraft('');
                  setShowProductModal(false);
                  void loadProductChangeRequests();
                  return;
                }

                const existingProd = products.find((p) => p.id === editingProduct.id);
                const isUnpublishingProd =
                  Boolean(existingProd) &&
                  existingProd?.isPublished !== false &&
                  editingProduct.isPublished === false;
                const isSettingZeroStockProd =
                  Boolean(existingProd) && stockQty === 0 && (existingProd?.stock ?? 0) > 0;
                if (
                  (isUnpublishingProd || isSettingZeroStockProd) &&
                  !catalogSafetyConfirmedRef.current
                ) {
                  const impact = await fetchCatalogOrderImpact('product', editingProduct.id);
                  if (impact.activeOrders > 0 || impact.activeInstalmentOrders > 0) {
                    setSavingProduct(false);
                    setCatalogSafetyModal({
                      kind: isSettingZeroStockProd ? 'zero_stock' : 'unpublish',
                      targetType: 'product',
                      targetId: editingProduct.id,
                      targetName: safeName,
                      ...impact,
                      onConfirmProceed: () => {
                        catalogSafetyConfirmedRef.current = true;
                        setCatalogSafetyModal(null);
                        productEditorFormRef.current?.requestSubmit();
                      },
                    });
                    return;
                  }
                }
                catalogSafetyConfirmedRef.current = false;

                const productRowPayload: Record<string, unknown> = {
                  id: editingProduct.id,
                  name: safeName,
                  model: safeModel,
                  category: editingProduct.category,
                  description: safeDesc,
                  specs: safeSpecs,
                  price_ngn: retailPrice,
                  installer_price_ngn: instPrice,
                  image_url: safeImage,
                  gallery_images: normalizedGallery,
                  warranty: safeWarranty,
                  allow_instalment: editingProduct.allowInstalment !== false,
                  requires_installation: Boolean(editingProduct.requiresInstallation),
                  instalment_config: editingProduct.instalmentConfig ?? null,
                  monthly_markup_percent: monthlyMarkup,
                  is_best_seller: Boolean(editingProduct.isBestSeller),
                  is_published: Boolean(editingProduct.isPublished),
                  is_demo: false,
                };
                let { error: prodErr } = await supabase
                  .from('products')
                  .upsert(productRowPayload, { onConflict: 'id' });
                let productGalleryColumnMissing = false;
                if (
                  prodErr &&
                  /gallery_images|requires_installation|instalment_config|PGRST204|42703/i.test(
                    prodErr.message || ''
                  )
                ) {
                  productGalleryColumnMissing =
                    normalizedGallery.length > 1 &&
                    /gallery_images|PGRST204|42703/i.test(prodErr.message || '');
                  delete productRowPayload.gallery_images;
                  delete productRowPayload.requires_installation;
                  delete productRowPayload.instalment_config;
                  const retryRes = await supabase
                    .from('products')
                    .upsert(productRowPayload, { onConflict: 'id' });
                  prodErr = retryRes.error;
                }
                if (prodErr) throw new Error(prodErr.message || 'Unable to save product.');

                const { error: invErr } = await supabase.from('inventory').upsert(
                  {
                    product_id: editingProduct.id,
                    stock_quantity: stockQty,
                    low_stock_threshold: lowThresh,
                  },
                  { onConflict: 'product_id' }
                );
                if (invErr) throw new Error(invErr.message || 'Unable to update product stock.');
                refreshAllStoreAndAdmin();
                await writeAuditLog({
                  action: 'SAVE_PRODUCT',
                  targetType: 'product',
                  targetId: editingProduct.id,
                  details: `Saved product ${safeName} (${safeModel}).`,
                });
                const galleryWarningSuffix = productGalleryColumnMissing
                  ? ' Note: only the primary photo saved because the database gallery_images column migration (202612140001) has not been executed yet.'
                  : '';
                if (notifyUsersOnProductSave && editingProduct.isPublished && canSendCampaigns) {
                  try {
                    const broadcastRes = await broadcastToAllCustomers({
                      subject: `New Product Alert: ${safeName} at OFFNOT ENERGY`,
                      message: `Good news! ${safeName} (${safeModel}) is now available in our ${editingProduct.category} catalog.\n\nPrice: ${
                        retailPrice > 0 ? formatNgn(retailPrice) : 'Contact Branch for Price'
                      }\nSpecs: ${safeSpecs}\n\n${safeDesc}\n\nShop online or visit our Dugbe Head Office and Dalute Branch in Ibadan.`,
                      campaignType: 'new_product',
                      notifType: 'NEW_PRODUCT_ANNOUNCEMENT',
                    });
                    showNotice(
                      `Saved ${safeName} and notified ${broadcastRes.inAppSavedCount} customer accounts (${broadcastRes.sentCount} emails sent).${galleryWarningSuffix}`
                    );
                  } catch (broadcastErr) {
                    showNotice(
                      `Saved ${safeName}, but customer broadcast could not complete: ${
                        broadcastErr instanceof Error ? broadcastErr.message : 'Unknown error'
                      }.${galleryWarningSuffix}`
                    );
                  }
                } else {
                  showNotice(`Saved product ${safeName}.${galleryWarningSuffix}`);
                }
                setNotifyUsersOnProductSave(false);
                setProductPhotoUrlDraft('');
                setShowProductModal(false);
              } catch (err) {
                console.error('Product save error:', err);
                const msg = err instanceof Error ? err.message : 'Unable to save product.';
                setProductModalError(msg);
                showError(msg);
              } finally {
                setSavingProduct(false);
              }
            }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 text-slate-900 dark:text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {canProposeCatalogUpdates ? 'Propose Product Update' : 'Product Details'}
              </h3>
              <button
                type="button"
                onClick={() => setShowProductModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {canProposeCatalogUpdates && (
              <div className="rounded-lg border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/40 p-3 text-xs text-orange-900 dark:text-orange-200">
                <strong>Approval Workflow:</strong> Sales Representatives cannot modify the live product catalog directly. Your changes will be reviewed by Management before going live.
              </div>
            )}

            {productModalError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-800 dark:text-red-200">
                {productModalError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Product Name</label>
                <input
                  required
                  value={editingProduct.name}
                  onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Model Code</label>
                <input
                  required
                  value={editingProduct.model}
                  onChange={(e) => setEditingProduct({ ...editingProduct, model: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Category</label>
                <select
                  value={editingProduct.category}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      category: e.target.value as ProductCategory,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {Array.from(
                    new Set(
                      [...storeCategories, ...PRODUCT_CATEGORIES, editingProduct.category].filter(
                        Boolean
                      )
                    )
                  ).map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">End-User Retail Price (₦)</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={editingProduct.priceNgn}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, priceNgn: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-orange-800 dark:text-orange-400">
                  Installer Wholesale Price (₦)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editingProduct.installerPriceNgn ?? editingProduct.priceNgn}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      installerPriceNgn: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Stock Quantity</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={editingProduct.stock}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, stock: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Warranty</label>
                <input
                  value={editingProduct.warranty || ''}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, warranty: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
            </div>

            <div className="text-xs space-y-2.5">
              {(() => {
                const productGallery = normalizeGalleryImageList(
                  editingProduct.imageUrl,
                  editingProduct.galleryImages
                );
                const remainingSlots = Math.max(0, 10 - productGallery.length);
                const commitProductGallery = (nextList: string[]) => {
                  const normalized = nextList.slice(0, 10);
                  setEditingProduct((prev) =>
                    prev
                      ? {
                          ...prev,
                          imageUrl: normalized[0] || '',
                          galleryImages: normalized,
                        }
                      : prev
                  );
                };
                const handleAddProductPhotoUrl = () => {
                  const candidate = sanitizeCatalogImageUrl(productPhotoUrlDraft.trim(), '');
                  if (!candidate) {
                    const msg =
                      'Enter a valid HTTPS image URL (or use Upload Photos to upload from your device).';
                    setProductModalError(msg);
                    showError(msg);
                    return;
                  }
                  if (productGallery.includes(candidate)) {
                    setProductPhotoUrlDraft('');
                    showNotice('That photo is already in this product gallery.');
                    return;
                  }
                  if (remainingSlots <= 0) {
                    const msg = 'Maximum of 10 photos per product reached.';
                    setProductModalError(msg);
                    showError(msg);
                    return;
                  }
                  setProductModalError('');
                  const next = normalizeGalleryImageList(
                    productGallery[0] || candidate,
                    [...productGallery, candidate]
                  );
                  commitProductGallery(next);
                  setProductPhotoUrlDraft('');
                };
                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-semibold">
                        Product Photos ({productGallery.length}/10 · Real Supabase Storage)
                      </label>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                        Recommended: 800 × 800 px JPG/PNG/WebP
                      </span>
                    </div>

                    {productGallery.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {productGallery.map((photoUrl, idx) => (
                          <div
                            key={`prod-gal-${photoUrl}-${idx}`}
                            className={`rounded-lg border p-1.5 bg-slate-50 dark:bg-slate-950 space-y-1.5 ${
                              idx === 0
                                ? 'border-emerald-600 dark:border-emerald-400'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="aspect-square rounded bg-white dark:bg-slate-900 overflow-hidden flex items-center justify-center p-1">
                              <img
                                src={photoUrl}
                                alt={`Product photo ${idx + 1}`}
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              {idx === 0 ? (
                                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                  Primary
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const reordered = [
                                      photoUrl,
                                      ...productGallery.filter((u) => u !== photoUrl),
                                    ];
                                    commitProductGallery(reordered);
                                  }}
                                  className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  Set Main
                                </button>
                              )}
                              <div className="flex items-center gap-1">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Move product photo ${idx + 1} left`}
                                    onClick={() => {
                                      const next = [...productGallery];
                                      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                      commitProductGallery(next);
                                    }}
                                    className="p-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <ChevronLeft className="w-3 h-3" />
                                  </button>
                                )}
                                {idx < productGallery.length - 1 && (
                                  <button
                                    type="button"
                                    aria-label={`Move product photo ${idx + 1} right`}
                                    onClick={() => {
                                      const next = [...productGallery];
                                      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                      commitProductGallery(next);
                                    }}
                                    className="p-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <ChevronRight className="w-3 h-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitProductGallery(
                                      productGallery.filter((u) => u !== photoUrl)
                                    )
                                  }
                                  className="font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold ${
                          uploadingProductPhotos || remainingSlots === 0
                            ? 'opacity-60 cursor-not-allowed'
                            : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Upload className="w-4 h-4" />
                        {uploadingProductPhotos
                          ? productUploadProgress || 'Uploading...'
                          : remainingSlots === 0
                            ? 'Max 10 Photos'
                            : 'Upload Photo(s)'}
                        <input
                          type="file"
                          multiple
                          disabled={uploadingProductPhotos || remainingSlots === 0}
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const rawFiles = Array.from(input.files || []);
                            if (rawFiles.length === 0) return;
                            if (remainingSlots <= 0) {
                              showError(
                                'Maximum of 10 photos per product reached. Remove a photo first.'
                              );
                              input.value = '';
                              return;
                            }
                            const files = rawFiles.slice(0, remainingSlots);
                            const skippedCount = rawFiles.length - files.length;
                            setProductModalError('');
                            setUploadingProductPhotos(true);
                            let uploadedCount = 0;
                            try {
                              for (let idx = 0; idx < files.length; idx++) {
                                setProductUploadProgress(
                                  `Uploading ${idx + 1} of ${files.length}...`
                                );
                                const url = await uploadImageToOffnotStorage(files[idx], {
                                  bucket: 'product-images',
                                  folder: editingProduct.id || 'product',
                                });
                                uploadedCount += 1;
                                setEditingProduct((prev) => {
                                  if (!prev) return prev;
                                  const existing = normalizeGalleryImageList(
                                    prev.imageUrl,
                                    prev.galleryImages
                                  );
                                  const merged = normalizeGalleryImageList(
                                    prev.imageUrl || url,
                                    [...existing, url]
                                  );
                                  return {
                                    ...prev,
                                    imageUrl: merged[0] || '',
                                    galleryImages: merged,
                                  };
                                });
                              }
                              showNotice(
                                `Uploaded ${uploadedCount} product photo(s) to Supabase Storage.${
                                  skippedCount > 0
                                    ? ` (${skippedCount} skipped because max is 10 photos.)`
                                    : ''
                                } Remember to tap Save Product.`
                              );
                            } catch (err) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to upload product photo.';
                              const prefix =
                                uploadedCount > 0
                                  ? `${uploadedCount} photo(s) uploaded, stopped on next file: `
                                  : '';
                              setProductModalError(`${prefix}${msg}`);
                              showError(`${prefix}${msg}`);
                            } finally {
                              setUploadingProductPhotos(false);
                              setProductUploadProgress('');
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                      <div className="flex flex-1 min-w-[210px] items-center gap-1.5">
                        <input
                          value={productPhotoUrlDraft}
                          onChange={(e) => setProductPhotoUrlDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddProductPhotoUrl();
                            }
                          }}
                          placeholder="Paste image URL (https://...)"
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                        />
                        <button
                          type="button"
                          disabled={remainingSlots === 0 || !productPhotoUrlDraft.trim()}
                          onClick={handleAddProductPhotoUrl}
                          className="px-3 py-2 rounded-lg border border-emerald-700 text-emerald-700 dark:text-emerald-400 dark:border-emerald-500 font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          Add URL
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="text-xs">
              <label className="block font-semibold mb-1">Key Specifications</label>
              <input
                required
                value={editingProduct.specs}
                onChange={(e) => setEditingProduct({ ...editingProduct, specs: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
              />
            </div>

            <div className="text-xs">
              <label className="block font-semibold mb-1">Description</label>
              <textarea
                required
                rows={3}
                value={editingProduct.description}
                onChange={(e) =>
                  setEditingProduct({ ...editingProduct, description: e.target.value })
                }
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
              />
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 space-y-3 text-xs">
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingProduct.allowInstalment !== false}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, allowInstalment: e.target.checked })
                  }
                  className="accent-emerald-700"
                />
                Allow Weekly &amp; Monthly Instalments (up to 12 months / 52 weeks when order ≥{' '}
                {formatNgn(storeSettings.minProductInstalmentNgn ?? 100000)})
              </label>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.requiresInstallation)}
                  onChange={(e) =>
                    setEditingProduct({
                      ...editingProduct,
                      requiresInstallation: e.target.checked,
                    })
                  }
                  className="accent-emerald-700"
                />
                Requires Engineer Site Installation (uncheck for Branch Pickup / Home Delivery only)
              </label>
              {editingProduct.allowInstalment !== false && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Max Monthly Duration Override (1–12 Months)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={MAX_MONTHLY_DURATION}
                        placeholder="Default (12)"
                        value={editingProduct.instalmentConfig?.maxDurationMonths ?? ''}
                        onChange={(e) => {
                          const v = e.target.value ? Math.min(MAX_MONTHLY_DURATION, Math.max(1, Number(e.target.value))) : undefined;
                          setEditingProduct({
                            ...editingProduct,
                            instalmentConfig: {
                              ...(editingProduct.instalmentConfig || {}),
                              maxDurationMonths: v,
                            },
                          });
                        }}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Max Weekly Duration Override (1–52 Weeks)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={MAX_WEEKLY_DURATION}
                        placeholder="Default (52)"
                        value={editingProduct.instalmentConfig?.maxDurationWeeks ?? ''}
                        onChange={(e) => {
                          const v = e.target.value ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, Number(e.target.value))) : undefined;
                          setEditingProduct({
                            ...editingProduct,
                            instalmentConfig: {
                              ...(editingProduct.instalmentConfig || {}),
                              maxDurationWeeks: v,
                            },
                          });
                        }}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num"
                      />
                    </div>
                  </div>
                  {(() => {
                    const globalMonthly = getActiveMonthlyDurations(pricingConfigForm);
                    const globalWeekly = getActiveWeeklyDurations(pricingConfigForm);
                    const itemMonthly = editingProduct.instalmentConfig?.allowedMonthlyDurations;
                    const activeProdMonths = Array.isArray(itemMonthly)
                      ? itemMonthly
                      : globalMonthly;
                    const itemWeekly = editingProduct.instalmentConfig?.allowedWeeklyDurations;
                    const activeProdWeeks = Array.isArray(itemWeekly) ? itemWeekly : globalWeekly;
                    return (
                      <div className="space-y-2.5 text-[11px]">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              Allowed Monthly Durations for This Product (1–12m):
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProduct({
                                    ...editingProduct,
                                    instalmentConfig: {
                                      ...(editingProduct.instalmentConfig || {}),
                                      allowedMonthlyDurations: [...APPROVED_MONTHLY_DURATIONS],
                                    },
                                  })
                                }
                                className="px-2 py-0.5 rounded border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold cursor-pointer"
                              >
                                All 12m
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProduct({
                                    ...editingProduct,
                                    instalmentConfig: {
                                      ...(editingProduct.instalmentConfig || {}),
                                      allowedMonthlyDurations: [],
                                    },
                                  })
                                }
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                              >
                                None
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2.5">
                            {ALL_MONTHLY_CONFIG_DURATIONS.map((m) => (
                              <label key={`prod-m-${m}`} className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeProdMonths.includes(m)}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? Array.from(new Set([...activeProdMonths, m])).sort((a, b) => a - b)
                                      : activeProdMonths.filter((x) => x !== m);
                                    setEditingProduct({
                                      ...editingProduct,
                                      instalmentConfig: {
                                        ...(editingProduct.instalmentConfig || {}),
                                        allowedMonthlyDurations: next,
                                      },
                                    });
                                  }}
                                  className="accent-emerald-700"
                                />
                                <span>{m}m</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                            <span className="font-semibold text-slate-700 dark:text-slate-300">
                              Allowed Weekly Durations for This Product ({activeProdWeeks.length} active):
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProduct({
                                    ...editingProduct,
                                    instalmentConfig: {
                                      ...(editingProduct.instalmentConfig || {}),
                                      allowedWeeklyDurations: [...APPROVED_WEEKLY_DURATIONS],
                                    },
                                  })
                                }
                                className="px-2 py-0.5 rounded border border-orange-600/40 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 font-bold cursor-pointer"
                              >
                                Presets
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProduct({
                                    ...editingProduct,
                                    instalmentConfig: {
                                      ...(editingProduct.instalmentConfig || {}),
                                      allowedWeeklyDurations: [...ALL_WEEKLY_CONFIG_DURATIONS],
                                    },
                                  })
                                }
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                              >
                                All 52w
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingProduct({
                                    ...editingProduct,
                                    instalmentConfig: {
                                      ...(editingProduct.instalmentConfig || {}),
                                      allowedWeeklyDurations: [],
                                    },
                                  })
                                }
                                className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                              >
                                Disable Weekly
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto pr-1">
                            {ALL_WEEKLY_CONFIG_DURATIONS.filter(
                              (w) =>
                                pricingConfigForm.weeklyRates[String(w)]?.active ||
                                activeProdWeeks.includes(w)
                            ).map((w) => (
                              <label key={`prod-w-${w}`} className="inline-flex items-center gap-1 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={activeProdWeeks.includes(w)}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? Array.from(new Set([...activeProdWeeks, w])).sort((a, b) => a - b)
                                      : activeProdWeeks.filter((x) => x !== w);
                                    setEditingProduct({
                                      ...editingProduct,
                                      instalmentConfig: {
                                        ...(editingProduct.instalmentConfig || {}),
                                        allowedWeeklyDurations: next,
                                      },
                                    });
                                  }}
                                  className="accent-orange-600"
                                />
                                <span>{w}w</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Customize permitted durations for this product independently without changing global Settings rates (Pay Once follows the Super-Admin Pay Once rate, never compounded).
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-6 text-xs font-semibold">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingProduct.isPublished}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isPublished: e.target.checked })
                  }
                  className="accent-emerald-700"
                />
                Published in Store
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editingProduct.isBestSeller)}
                  onChange={(e) =>
                    setEditingProduct({ ...editingProduct, isBestSeller: e.target.checked })
                  }
                  className="accent-emerald-700"
                />
                Best Seller
              </label>
              {canSendCampaigns && !canProposeCatalogUpdates && (
                <label className="flex items-center gap-2 cursor-pointer text-emerald-800 dark:text-emerald-400">
                  <input
                    type="checkbox"
                    checked={notifyUsersOnProductSave}
                    onChange={(e) => setNotifyUsersOnProductSave(e.target.checked)}
                    className="accent-emerald-700"
                  />
                  Email &amp; notify all users about this new product
                </label>
              )}
            </div>

            {canProposeCatalogUpdates && (
              <div className="text-xs">
                <label className="block font-semibold text-orange-900 dark:text-orange-300 mb-1">
                  Reason for Change (Required for Management Approval) *
                </label>
                <textarea
                  required
                  minLength={3}
                  maxLength={1000}
                  rows={2}
                  value={productProposalReason}
                  onChange={(e) => setProductProposalReason(e.target.value)}
                  placeholder="Explain why this price, stock, or specification change is needed..."
                  className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={savingProduct}
              className="w-full py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {savingProduct
                ? canProposeCatalogUpdates
                  ? 'Submitting Proposal...'
                  : 'Saving Product...'
                : canProposeCatalogUpdates
                  ? 'Submit Proposal for Management Approval'
                  : 'Save Product'}
            </button>
          </form>
        </div>
      )}

      {/* Package Editor Modal */}
      {showPackageModal && editingPackage && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            ref={packageEditorFormRef}
            onSubmit={async (e) => {
              e.preventDefault();
              if (savingPackage) return;
              setPackageModalError('');
              const safeName = editingPackage.name.trim().slice(0, 160);
              const safeKva = editingPackage.capacityKva.trim().slice(0, 60);
              const safeInv = editingPackage.inverterCapacity.trim().slice(0, 120);
              const safeBat = editingPackage.batteryCapacity.trim().slice(0, 120);
              const safeTech = editingPackage.batteryTechnology.trim().slice(0, 120);
              const safeWatt = editingPackage.panelWattage.trim().slice(0, 100);
              const safeAcc =
                editingPackage.accessoriesIncluded.trim().slice(0, 1000) ||
                'DC/AC Surge Protection Devices, Breaker Box, DC & AC Solar Cables, Mounting Rails';
              const safeInst =
                editingPackage.installationDetails.trim().slice(0, 1000) ||
                'Professional rooftop mounting, commissioning, and load testing after 100% full payment.';
              const safeWar =
                editingPackage.warrantyInfo.trim().slice(0, 500) ||
                'Official OFFNOT ENERGY & Manufacturer Warranty';
              const safeDesc = editingPackage.description.trim().slice(0, 2500);
              if (!safeName || !safeKva || !safeInv || !safeBat || !safeTech || !safeWatt || !safeDesc) {
                const msg =
                  'Please fill in Package Name, Capacity, Inverter, Battery, Panel Wattage, and Description.';
                setPackageModalError(msg);
                showError(msg);
                return;
              }
              const isSpecialPkg = Boolean(editingPackage.isSpecialCustomerPackage);
              const selectedCustomer = isSpecialPkg
                ? customerUsersList.find((u) => u.uid === editingPackage.assignedUserId)
                : undefined;
              const safeAssignedUid = isSpecialPkg
                ? (selectedCustomer?.uid || editingPackage.assignedUserId || '').trim().slice(0, 128)
                : '';
              const safeAssignedEmail = isSpecialPkg
                ? (selectedCustomer?.email || editingPackage.assignedUserEmail || '').trim().slice(0, 160)
                : '';
              const safeAssignedName = isSpecialPkg
                ? (selectedCustomer?.displayName || editingPackage.assignedUserName || '').trim().slice(0, 120)
                : '';
              const safeSpecialNote = isSpecialPkg
                ? (editingPackage.specialNote || '').trim().slice(0, 1000)
                : '';
              if (isSpecialPkg && !safeAssignedUid) {
                const msg = 'Please select a registered customer for this Special Package.';
                setPackageModalError(msg);
                showError(msg);
                return;
              }
              setSavingPackage(true);
              try {
                assertWritableDb();
                if (!supabase) throw new Error('Supabase client is not configured.');
                const explicitAllowedDurations = Array.isArray(editingPackage.allowedDurations)
                  ? editingPackage.allowedDurations
                      .map(Number)
                      .filter((d) => Number.isInteger(d) && d >= 1 && d <= MAX_MONTHLY_DURATION)
                  : [...APPROVED_MONTHLY_DURATIONS];
                const safePrice = Math.max(0, Math.round(Number(editingPackage.priceNgn) || 0));
                const safeSurcharge = Math.max(
                  0,
                  Math.round(Number(editingPackage.instalmentSurchargeNgn) || 0)
                );
                const safeLoad = (editingPackage.loadCapacity || '').trim().slice(0, 1000);
                const panelQty = Math.max(0, Math.round(Number(editingPackage.panelQuantity) || 0));
                const monthlyMarkup =
                  typeof editingPackage.monthlyMarkupPercent === 'number' &&
                  Number.isFinite(editingPackage.monthlyMarkupPercent)
                    ? Math.min(50, Math.max(0, editingPackage.monthlyMarkupPercent))
                    : null;
                const normalizedPkgGallery = normalizeGalleryImageList(
                  editingPackage.imageUrl,
                  editingPackage.galleryImages
                );
                const safeImageUrl = normalizedPkgGallery[0] || '';
                const initDepPct = Math.min(
                  90,
                  Math.max(0, Number(editingPackage.initialDepositPercent) || 0)
                );
                const adminChgPct = Math.min(
                  50,
                  Math.max(0, Number(editingPackage.adminChargePercent) || 0)
                );

                const sbDurations = explicitAllowedDurations;
                const pkgConfigSynced = {
                  ...(editingPackage.instalmentConfig || {}),
                  allowedMonthlyDurations: explicitAllowedDurations,
                };
                const existingPkg = [...packages, ...staffSpecialPackages].find(
                  (p) => p.id === editingPackage.id
                );
                const isUnpublishingPkg =
                  Boolean(existingPkg) &&
                  existingPkg?.isPublished !== false &&
                  (isSpecialPkg ? false : Boolean(editingPackage.isPublished)) === false;
                if (isUnpublishingPkg && !catalogSafetyConfirmedRef.current) {
                  const impact = await fetchCatalogOrderImpact('package', editingPackage.id);
                  if (impact.activeOrders > 0 || impact.activeInstalmentOrders > 0) {
                    setSavingPackage(false);
                    setCatalogSafetyModal({
                      kind: 'unpublish',
                      targetType: 'package',
                      targetId: editingPackage.id,
                      targetName: safeName,
                      ...impact,
                      onConfirmProceed: () => {
                        catalogSafetyConfirmedRef.current = true;
                        setCatalogSafetyModal(null);
                        packageEditorFormRef.current?.requestSubmit();
                      },
                    });
                    return;
                  }
                }
                catalogSafetyConfirmedRef.current = false;

                const pkgRowPayload: Record<string, unknown> = {
                  id: editingPackage.id,
                  name: safeName,
                  capacity_kva: safeKva,
                  inverter_capacity: safeInv,
                  battery_capacity: safeBat,
                  battery_technology: safeTech,
                  panel_quantity: panelQty,
                  panel_wattage: safeWatt,
                  accessories_included: safeAcc,
                  installation_details: safeInst,
                  warranty_info: safeWar,
                  load_capacity: safeLoad,
                  description: safeDesc,
                  price_ngn: safePrice,
                  instalment_surcharge_ngn: safeSurcharge,
                  monthly_markup_percent: monthlyMarkup,
                  image_url: safeImageUrl,
                  gallery_images: normalizedPkgGallery,
                  allowed_durations: sbDurations,
                  requires_installation: editingPackage.requiresInstallation !== false,
                  instalment_config: pkgConfigSynced,
                  initial_deposit_percent: initDepPct,
                  admin_charge_percent: adminChgPct,
                  is_featured: isSpecialPkg ? false : Boolean(editingPackage.isFeatured),
                  is_published: isSpecialPkg ? false : Boolean(editingPackage.isPublished),
                  is_special_customer_package: isSpecialPkg,
                  assigned_user_id:
                    isSpecialPkg && UUID_RE.test(safeAssignedUid) ? safeAssignedUid : null,
                  assigned_user_email: isSpecialPkg ? safeAssignedEmail || null : null,
                  assigned_user_name: isSpecialPkg ? safeAssignedName || null : null,
                  special_note: isSpecialPkg ? safeSpecialNote || null : null,
                  is_demo: false,
                };
                let { error: pkgErr } = await supabase
                  .from('solar_packages')
                  .upsert(pkgRowPayload, { onConflict: 'id' });
                let pkgGalleryColumnMissing = false;
                if (
                  pkgErr &&
                  /gallery_images|requires_installation|instalment_config|PGRST204|42703/i.test(
                    pkgErr.message || ''
                  )
                ) {
                  pkgGalleryColumnMissing =
                    normalizedPkgGallery.length > 1 &&
                    /gallery_images|PGRST204|42703/i.test(pkgErr.message || '');
                  delete pkgRowPayload.gallery_images;
                  delete pkgRowPayload.requires_installation;
                  delete pkgRowPayload.instalment_config;
                  const retryRes = await supabase
                    .from('solar_packages')
                    .upsert(pkgRowPayload, { onConflict: 'id' });
                  pkgErr = retryRes.error;
                }
                if (pkgErr) throw new Error(pkgErr.message || 'Unable to save package.');
                refreshAllStoreAndAdmin();
                await writeAuditLog({
                  action: isSpecialPkg ? 'SAVE_SPECIAL_PACKAGE' : 'SAVE_PACKAGE',
                  targetType: 'package',
                  targetId: editingPackage.id,
                  details: isSpecialPkg
                    ? `Assigned Special Package "${safeName}" (${safeKva}) to ${safeAssignedName || safeAssignedEmail || safeAssignedUid}.`
                    : `Saved solar package ${safeName} (${safeKva}).`,
                });
                const pkgGalleryWarningSuffix = pkgGalleryColumnMissing
                  ? ' Note: only the primary photo saved because the database gallery_images column migration (202612140001) has not been executed yet.'
                  : '';
                if (isSpecialPkg) {
                  if (notifySpecialUser && safeAssignedUid) {
                    await logAndSendNotification({
                      userId: safeAssignedUid,
                      recipientEmail: safeAssignedEmail,
                      recipientPhone: selectedCustomer?.phone || undefined,
                      type: 'SPECIAL_PACKAGE_ASSIGNED',
                      title: `Special Solar Package Prepared For You: ${safeName}`,
                      message: `Hello ${safeAssignedName || 'Valued Customer'}, OFFNOT ENERGY prepared a private special solar package "${safeName}" (${safeKva}) at ${formatNgn(safePrice)} exclusively on your account.${safeSpecialNote ? ` Note: ${safeSpecialNote}` : ''} Open Solar Packages or your Account dashboard to review and place your order.`,
                    });
                    showNotice(
                      `Special package "${safeName}" saved and ${safeAssignedName || safeAssignedEmail} has been notified.${pkgGalleryWarningSuffix}`
                    );
                  } else {
                    showNotice(
                      `Special package "${safeName}" assigned to ${safeAssignedName || safeAssignedEmail || safeAssignedUid}.${pkgGalleryWarningSuffix}`
                    );
                  }
                } else if (notifyUsersOnPackageSave && editingPackage.isPublished && canSendCampaigns) {
                  try {
                    const broadcastRes = await broadcastToAllCustomers({
                      subject: `New Solar Package Launch: ${safeName} (${safeKva})`,
                      message: `Introducing ${safeName} (${safeKva}) at OFFNOT ENERGY!\n\nPrice: ${formatNgn(
                        safePrice
                      )}\nSpecs: ${safeInv} · ${safeBat} · ${
                        Math.max(0, Math.round(Number(editingPackage.panelQuantity) || 0))
                      } Solar Panels (${safeWatt})\n${
                        safeLoad ? `What It Can Carry: ${safeLoad}\n` : ''
                      }\n${safeDesc}\n\nEligible for full payment or flexible weekly & monthly instalments up to 1 year.`,
                      campaignType: 'new_product',
                      notifType: 'NEW_PRODUCT_ANNOUNCEMENT',
                    });
                    showNotice(
                      `Saved ${safeName} and notified ${broadcastRes.inAppSavedCount} customer accounts (${broadcastRes.sentCount} emails sent).${pkgGalleryWarningSuffix}`
                    );
                  } catch (broadcastErr) {
                    showNotice(
                      `Saved ${safeName}, but customer broadcast could not complete: ${
                        broadcastErr instanceof Error ? broadcastErr.message : 'Unknown error'
                      }.${pkgGalleryWarningSuffix}`
                    );
                  }
                } else {
                  showNotice(`Saved solar package ${safeName}.${pkgGalleryWarningSuffix}`);
                }
                setNotifyUsersOnPackageSave(false);
                setPackagePhotoUrlDraft('');
                setShowPackageModal(false);
              } catch (err) {
                console.error('Package save error:', err);
                const msg = err instanceof Error ? err.message : 'Unable to save solar package.';
                setPackageModalError(msg);
                showError(msg);
              } finally {
                setSavingPackage(false);
              }
            }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 text-slate-900 dark:text-slate-100"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Solar Package Editor
              </h3>
              <button
                type="button"
                onClick={() => setShowPackageModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {packageModalError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-800 dark:text-red-200">
                {packageModalError}
              </div>
            )}

            {isSuperAdmin && (
              <div className="rounded-xl border border-orange-200 dark:border-orange-900 bg-orange-50/70 dark:bg-orange-950/30 p-3.5 space-y-2.5 text-xs">
                <label className="flex items-center gap-2 font-bold text-orange-900 dark:text-orange-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingPackage.isSpecialCustomerPackage)}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      const firstUser = customerUsersList[0];
                      setEditingPackage({
                        ...editingPackage,
                        isSpecialCustomerPackage: checked,
                        isPublished: checked ? false : true,
                        isFeatured: checked ? false : editingPackage.isFeatured,
                        assignedUserId: checked
                          ? editingPackage.assignedUserId || firstUser?.uid || ''
                          : '',
                        assignedUserEmail: checked
                          ? editingPackage.assignedUserEmail || firstUser?.email || ''
                          : '',
                        assignedUserName: checked
                          ? editingPackage.assignedUserName || firstUser?.displayName || ''
                          : '',
                      });
                    }}
                    className="accent-orange-600"
                  />
                  Private Special Package (Only visible to selected customer)
                </label>

                {editingPackage.isSpecialCustomerPackage && (
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Assign to Registered Customer *
                      </label>
                      <select
                        value={editingPackage.assignedUserId || ''}
                        onChange={(e) => {
                          const target = customerUsersList.find((u) => u.uid === e.target.value);
                          setEditingPackage({
                            ...editingPackage,
                            assignedUserId: e.target.value,
                            assignedUserEmail: target?.email || '',
                            assignedUserName: target?.displayName || '',
                          });
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                      >
                        <option value="">-- Select Registered Customer --</option>
                        {customerUsersList.map((u) => (
                          <option key={u.uid} value={u.uid}>
                            {(u.displayName || 'Customer') +
                              (u.email ? ` (${u.email})` : '') +
                              (u.phone ? ` · ${u.phone}` : '')}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Personal Note for Customer (Optional)
                      </label>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={editingPackage.specialNote || ''}
                        onChange={(e) =>
                          setEditingPackage({ ...editingPackage, specialNote: e.target.value })
                        }
                        placeholder="e.g. Custom discounted quote prepared for your residence."
                        className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                      />
                    </div>
                    <label className="flex items-center gap-2 font-semibold text-orange-900 dark:text-orange-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notifySpecialUser}
                        onChange={(e) => setNotifySpecialUser(e.target.checked)}
                        className="accent-orange-600"
                      />
                      Send email &amp; account notification to this customer
                    </label>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Package Name</label>
                <input
                  required
                  value={editingPackage.name}
                  onChange={(e) => setEditingPackage({ ...editingPackage, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Capacity (e.g. 4kVA, 5kVA)</label>
                <input
                  required
                  value={editingPackage.capacityKva}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, capacityKva: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Full Payment Price (₦)</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={editingPackage.priceNgn}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, priceNgn: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1 text-orange-800 dark:text-orange-400">
                  Instalment Plan Fee Added (₦)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editingPackage.instalmentSurchargeNgn ?? 0}
                  onChange={(e) =>
                    setEditingPackage({
                      ...editingPackage,
                      instalmentSurchargeNgn: Number(e.target.value),
                    })
                  }
                  placeholder="e.g. 50000"
                  className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
                <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Optional legacy surcharge note; active checkout service charges follow Settings rates (Pay Once rate + up to 12 months / 52 weeks).
                </p>
              </div>
              <div className="sm:col-span-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 text-[11px] text-slate-600 dark:text-slate-300">
                <strong>Service Charge Policy:</strong> Duration-based percentage rates are governed centrally
                under <strong>Settings → Duration-Based Instalment Service Charges</strong>.{' '}
                {STRICT_RELEASE_POLICY_COPY}
              </div>
              <div>
                <label className="block font-semibold mb-1">Inverter Capacity</label>
                <input
                  required
                  value={editingPackage.inverterCapacity}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, inverterCapacity: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Battery Capacity</label>
                <input
                  required
                  value={editingPackage.batteryCapacity}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, batteryCapacity: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Battery Technology</label>
                <input
                  required
                  value={editingPackage.batteryTechnology}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, batteryTechnology: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Solar Panel Quantity</label>
                <input
                  required
                  type="number"
                  min={0}
                  value={editingPackage.panelQuantity}
                  onChange={(e) =>
                    setEditingPackage({
                      ...editingPackage,
                      panelQuantity: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Solar Panel Wattage</label>
                <input
                  required
                  value={editingPackage.panelWattage}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, panelWattage: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
            </div>

            <div className="text-xs space-y-2.5">
              {(() => {
                const packageGallery = normalizeGalleryImageList(
                  editingPackage.imageUrl,
                  editingPackage.galleryImages
                );
                const remainingPkgSlots = Math.max(0, 10 - packageGallery.length);
                const commitPackageGallery = (nextList: string[]) => {
                  const normalized = nextList.slice(0, 10);
                  setEditingPackage((prev) =>
                    prev
                      ? {
                          ...prev,
                          imageUrl: normalized[0] || '',
                          galleryImages: normalized,
                        }
                      : prev
                  );
                };
                const handleAddPackagePhotoUrl = () => {
                  const candidate = sanitizeCatalogImageUrl(packagePhotoUrlDraft.trim(), '');
                  if (!candidate) {
                    const msg =
                      'Enter a valid HTTPS image URL (or use Upload Photo(s) to upload from your device).';
                    setPackageModalError(msg);
                    showError(msg);
                    return;
                  }
                  if (packageGallery.includes(candidate)) {
                    setPackagePhotoUrlDraft('');
                    showNotice('That photo is already in this package gallery.');
                    return;
                  }
                  if (remainingPkgSlots <= 0) {
                    const msg = 'Maximum of 10 photos per solar package reached.';
                    setPackageModalError(msg);
                    showError(msg);
                    return;
                  }
                  setPackageModalError('');
                  const next = normalizeGalleryImageList(
                    packageGallery[0] || candidate,
                    [...packageGallery, candidate]
                  );
                  commitPackageGallery(next);
                  setPackagePhotoUrlDraft('');
                };
                return (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-semibold">
                        Package Photos ({packageGallery.length}/10 · Real Supabase Storage)
                      </label>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">
                        Recommended: 1200 × 900 px JPG/PNG/WebP
                      </span>
                    </div>

                    {packageGallery.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {packageGallery.map((photoUrl, idx) => (
                          <div
                            key={`pkg-gal-${photoUrl}-${idx}`}
                            className={`rounded-lg border p-1.5 bg-slate-50 dark:bg-slate-950 space-y-1.5 ${
                              idx === 0
                                ? 'border-emerald-600 dark:border-emerald-400'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <div className="aspect-[4/3] rounded bg-white dark:bg-slate-900 overflow-hidden flex items-center justify-center p-1">
                              <img
                                src={photoUrl}
                                alt={`Package photo ${idx + 1}`}
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="flex items-center justify-between gap-1 text-[10px]">
                              {idx === 0 ? (
                                <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                  Primary
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const reordered = [
                                      photoUrl,
                                      ...packageGallery.filter((u) => u !== photoUrl),
                                    ];
                                    commitPackageGallery(reordered);
                                  }}
                                  className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                                >
                                  Set Main
                                </button>
                              )}
                              <div className="flex items-center gap-1">
                                {idx > 0 && (
                                  <button
                                    type="button"
                                    aria-label={`Move package photo ${idx + 1} left`}
                                    onClick={() => {
                                      const next = [...packageGallery];
                                      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                      commitPackageGallery(next);
                                    }}
                                    className="p-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <ChevronLeft className="w-3 h-3" />
                                  </button>
                                )}
                                {idx < packageGallery.length - 1 && (
                                  <button
                                    type="button"
                                    aria-label={`Move package photo ${idx + 1} right`}
                                    onClick={() => {
                                      const next = [...packageGallery];
                                      [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                                      commitPackageGallery(next);
                                    }}
                                    className="p-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    <ChevronRight className="w-3 h-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    commitPackageGallery(
                                      packageGallery.filter((u) => u !== photoUrl)
                                    )
                                  }
                                  className="font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2.5">
                      <label
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold ${
                          uploadingPackagePhotos || remainingPkgSlots === 0
                            ? 'opacity-60 cursor-not-allowed'
                            : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Upload className="w-4 h-4" />
                        {uploadingPackagePhotos
                          ? packageUploadProgress || 'Uploading...'
                          : remainingPkgSlots === 0
                            ? 'Max 10 Photos'
                            : 'Upload Photo(s)'}
                        <input
                          type="file"
                          multiple
                          disabled={uploadingPackagePhotos || remainingPkgSlots === 0}
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          onChange={async (e) => {
                            const input = e.currentTarget;
                            const rawFiles = Array.from(input.files || []);
                            if (rawFiles.length === 0) return;
                            if (remainingPkgSlots <= 0) {
                              showError(
                                'Maximum of 10 photos per solar package reached. Remove a photo first.'
                              );
                              input.value = '';
                              return;
                            }
                            const files = rawFiles.slice(0, remainingPkgSlots);
                            const skippedCount = rawFiles.length - files.length;
                            setPackageModalError('');
                            setUploadingPackagePhotos(true);
                            let uploadedCount = 0;
                            try {
                              for (let idx = 0; idx < files.length; idx++) {
                                setPackageUploadProgress(
                                  `Uploading ${idx + 1} of ${files.length}...`
                                );
                                const url = await uploadImageToOffnotStorage(files[idx], {
                                  bucket: 'package-images',
                                  folder: editingPackage.id || 'package',
                                });
                                uploadedCount += 1;
                                setEditingPackage((prev) => {
                                  if (!prev) return prev;
                                  const existing = normalizeGalleryImageList(
                                    prev.imageUrl,
                                    prev.galleryImages
                                  );
                                  const merged = normalizeGalleryImageList(
                                    prev.imageUrl || url,
                                    [...existing, url]
                                  );
                                  return {
                                    ...prev,
                                    imageUrl: merged[0] || '',
                                    galleryImages: merged,
                                  };
                                });
                              }
                              showNotice(
                                `Uploaded ${uploadedCount} package photo(s) to Supabase Storage.${
                                  skippedCount > 0
                                    ? ` (${skippedCount} skipped because max is 10 photos.)`
                                    : ''
                                } Remember to tap Save Solar Package.`
                              );
                            } catch (err) {
                              const msg =
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to upload package photo.';
                              const prefix =
                                uploadedCount > 0
                                  ? `${uploadedCount} photo(s) uploaded, stopped on next file: `
                                  : '';
                              setPackageModalError(`${prefix}${msg}`);
                              showError(`${prefix}${msg}`);
                            } finally {
                              setUploadingPackagePhotos(false);
                              setPackageUploadProgress('');
                              input.value = '';
                            }
                          }}
                        />
                      </label>
                      <div className="flex flex-1 min-w-[210px] items-center gap-1.5">
                        <input
                          value={packagePhotoUrlDraft}
                          onChange={(e) => setPackagePhotoUrlDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddPackagePhotoUrl();
                            }
                          }}
                          placeholder="Paste image URL (https://...)"
                          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                        />
                        <button
                          type="button"
                          disabled={remainingPkgSlots === 0 || !packagePhotoUrlDraft.trim()}
                          onClick={handleAddPackagePhotoUrl}
                          className="px-3 py-2 rounded-lg border border-emerald-700 text-emerald-700 dark:text-emerald-400 dark:border-emerald-500 font-semibold hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          Add URL
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="text-xs space-y-3">
              <div>
                <label className="block font-semibold text-emerald-800 dark:text-emerald-400 mb-1">
                  What This Package Can Carry (Load Capacity)
                </label>
                <textarea
                  rows={2}
                  value={editingPackage.loadCapacity || ''}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, loadCapacity: e.target.value })
                  }
                  placeholder="e.g. 1 Inverter AC (1HP), 1 Fridge/Freezer, 2 TVs, 5 Fans, 15 LED Lights, Laptop & Starlink"
                  className="w-full px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Accessories Included</label>
                <input
                  required
                  value={editingPackage.accessoriesIncluded}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, accessoriesIncluded: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Installation Details</label>
                <input
                  required
                  value={editingPackage.installationDetails}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, installationDetails: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Warranty Information</label>
                <input
                  required
                  value={editingPackage.warrantyInfo}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, warrantyInfo: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Description</label>
                <textarea
                  required
                  rows={3}
                  value={editingPackage.description}
                  onChange={(e) =>
                    setEditingPackage({ ...editingPackage, description: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Initial Deposit (%)</label>
                <input
                  type="number"
                  min={0}
                  max={90}
                  value={editingPackage.initialDepositPercent ?? 0}
                  onChange={(e) =>
                    setEditingPackage({
                      ...editingPackage,
                      initialDepositPercent: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Admin Charge (%)</label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={editingPackage.adminChargePercent ?? 0}
                  onChange={(e) =>
                    setEditingPackage({
                      ...editingPackage,
                      adminChargePercent: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-sm font-mono-num"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">Allowed Monthly Durations (1–12 Months):</span>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() =>
                      setEditingPackage({
                        ...editingPackage,
                        allowedDurations: [...APPROVED_MONTHLY_DURATIONS],
                        instalmentConfig: {
                          ...(editingPackage.instalmentConfig || {}),
                          allowedMonthlyDurations: [...APPROVED_MONTHLY_DURATIONS],
                        },
                      })
                    }
                    className="px-2 py-0.5 rounded border border-emerald-600/40 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-bold cursor-pointer"
                  >
                    All 12m
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingPackage({
                        ...editingPackage,
                        allowedDurations: [],
                        instalmentConfig: {
                          ...(editingPackage.instalmentConfig || {}),
                          allowedMonthlyDurations: [],
                        },
                      })
                    }
                    className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                  >
                    None
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-semibold">
                {ALL_MONTHLY_CONFIG_DURATIONS.map((m) => (
                  <label key={m} className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingPackage.allowedDurations.includes(m)}
                      onChange={(e) => {
                        const filtered = editingPackage.allowedDurations.filter(
                          (d) => d >= 1 && d <= MAX_MONTHLY_DURATION
                        );
                        const next = e.target.checked
                          ? Array.from(new Set([...filtered, m])).sort((a, b) => a - b)
                          : filtered.filter((d) => d !== m);
                        setEditingPackage({
                          ...editingPackage,
                          allowedDurations: next,
                          instalmentConfig: {
                            ...(editingPackage.instalmentConfig || {}),
                            allowedMonthlyDurations: next,
                          },
                        });
                      }}
                      className="accent-emerald-700"
                    />
                    {m}m
                  </label>
                ))}
              </div>
              {(() => {
                const globalWeekly = getActiveWeeklyDurations(pricingConfigForm);
                const pkgWeeks = Array.isArray(editingPackage.instalmentConfig?.allowedWeeklyDurations)
                  ? editingPackage.instalmentConfig!.allowedWeeklyDurations!
                  : globalWeekly;
                return (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Allowed Weekly Durations for This Package ({pkgWeeks.length} active):
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditingPackage({
                              ...editingPackage,
                              instalmentConfig: {
                                ...(editingPackage.instalmentConfig || {}),
                                allowedWeeklyDurations: [...APPROVED_WEEKLY_DURATIONS],
                              },
                            })
                          }
                          className="px-2 py-0.5 rounded border border-orange-600/40 bg-orange-50 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 font-bold cursor-pointer"
                        >
                          Presets
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingPackage({
                              ...editingPackage,
                              instalmentConfig: {
                                ...(editingPackage.instalmentConfig || {}),
                                allowedWeeklyDurations: [...ALL_WEEKLY_CONFIG_DURATIONS],
                              },
                            })
                          }
                          className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
                        >
                          All 52w
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingPackage({
                              ...editingPackage,
                              instalmentConfig: {
                                ...(editingPackage.instalmentConfig || {}),
                                allowedWeeklyDurations: [],
                              },
                            })
                          }
                          className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold cursor-pointer"
                        >
                          Disable Weekly
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto pr-1">
                      {ALL_WEEKLY_CONFIG_DURATIONS.filter(
                        (w) =>
                          pricingConfigForm.weeklyRates[String(w)]?.active ||
                          pkgWeeks.includes(w)
                      ).map((w) => (
                        <label key={`pkg-w-${w}`} className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={pkgWeeks.includes(w)}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? Array.from(new Set([...pkgWeeks, w])).sort((a, b) => a - b)
                                : pkgWeeks.filter((x) => x !== w);
                              setEditingPackage({
                                ...editingPackage,
                                instalmentConfig: {
                                  ...(editingPackage.instalmentConfig || {}),
                                  allowedWeeklyDurations: next,
                                },
                              });
                            }}
                            className="accent-orange-600"
                          />
                          <span>{w}w</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })()}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Package Max Weekly Cap (1–52 Weeks)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={MAX_WEEKLY_DURATION}
                    placeholder="Default (52)"
                    value={editingPackage.instalmentConfig?.maxDurationWeeks ?? ''}
                    onChange={(e) => {
                      const v = e.target.value
                        ? Math.min(MAX_WEEKLY_DURATION, Math.max(1, Number(e.target.value)))
                        : undefined;
                      setEditingPackage({
                        ...editingPackage,
                        instalmentConfig: {
                          ...(editingPackage.instalmentConfig || {}),
                          maxDurationWeeks: v,
                        },
                      });
                    }}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono-num"
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  <label className="flex items-center gap-2 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingPackage.requiresInstallation !== false}
                      onChange={(e) =>
                        setEditingPackage({
                          ...editingPackage,
                          requiresInstallation: e.target.checked,
                        })
                      }
                      className="accent-emerald-700"
                    />
                    Includes Engineer Site Installation
                  </label>
                </div>
              </div>
            </div>

            {!editingPackage.isSpecialCustomerPackage && (
              <div className="flex flex-wrap items-center gap-6 text-xs font-semibold">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingPackage.isPublished}
                    onChange={(e) =>
                      setEditingPackage({ ...editingPackage, isPublished: e.target.checked })
                    }
                    className="accent-emerald-700"
                  />
                  Published
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingPackage.isFeatured)}
                    onChange={(e) =>
                      setEditingPackage({ ...editingPackage, isFeatured: e.target.checked })
                    }
                    className="accent-emerald-700"
                  />
                  Featured on Homepage
                </label>
                {canSendCampaigns && (
                  <label className="flex items-center gap-2 cursor-pointer text-emerald-800 dark:text-emerald-400">
                    <input
                      type="checkbox"
                      checked={notifyUsersOnPackageSave}
                      onChange={(e) => setNotifyUsersOnPackageSave(e.target.checked)}
                      className="accent-emerald-700"
                    />
                    Email &amp; notify all users about this new package
                  </label>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={savingPackage}
              className="w-full py-3 rounded-lg bg-emerald-700 text-white text-sm font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
            >
              {savingPackage ? 'Saving Solar Package...' : 'Save Solar Package'}
            </button>
          </form>
        </div>
      )}

      {/* Instalment Approval Modal */}
      {approvalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Review Instalment Application · {approvalOrder.orderNumber}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Customer: <strong>{approvalOrder.customerName}</strong> ({approvalOrder.customerPhone}
              )
              <br />
              Package: <strong>{approvalOrder.packageName || approvalOrder.items?.map((i) => `${i.name} ×${i.quantity}`).join(', ')}</strong> ·{' '}
              {formatNgn(approvalOrder.totalAmountNgn)} ({formatOrderPlanLabel(approvalOrder)})
            </p>
            <textarea
              rows={3}
              value={approvalNotes}
              onChange={(e) => setApprovalNotes(e.target.value)}
              placeholder="Optional approval or decline notes..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
            />
            {approvalError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-2.5 text-xs text-red-700 dark:text-red-300">
                {approvalError}
              </div>
            )}
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={decidingApproval}
                onClick={() => handleDecisionApproval('APPROVED')}
                className="flex-1 py-2.5 px-3 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {decidingApproval ? 'Saving...' : 'Approve Application'}
              </button>
              <button
                type="button"
                disabled={decidingApproval}
                onClick={() => handleDecisionApproval('REJECTED')}
                className="flex-1 py-2.5 px-3 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {decidingApproval ? 'Saving...' : 'Decline'}
              </button>
              <button
                type="button"
                disabled={decidingApproval}
                onClick={() => setApprovalOrder(null)}
                className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Payment Entry Modal */}
      {manualPayOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleRecordManualPayment}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Record Verified Payment · {manualPayOrder.orderNumber}
            </h3>
            <div className="text-xs space-y-3 text-slate-700 dark:text-slate-300">
              <div>
                <label className="block font-semibold mb-1">Amount (₦)</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={manualPayOrder.outstandingBalanceNgn}
                  value={manualPayAmount}
                  onChange={(e) => setManualPayAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Channel</label>
                <select
                  value={manualPayMethod}
                  onChange={(e) =>
                    setManualPayMethod(e.target.value as 'bank_transfer' | 'branch_cash')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                >
                  <option value="bank_transfer">Verified Bank Transfer</option>
                  <option value="branch_cash">Branch Cash / POS Payment</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Reference</label>
                <input
                  required
                  value={manualPayRef}
                  onChange={(e) => setManualPayRef(e.target.value)}
                  placeholder="Bank / POS Receipt Reference"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>
            </div>
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={savingManualPay}
                className="flex-1 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {savingManualPay ? 'Saving...' : 'Save Verified Payment'}
              </button>
              <button
                type="button"
                disabled={savingManualPay}
                onClick={() => setManualPayOrder(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delivery / Pickup / Conditional Installation Schedule Modal */}
      {scheduleOrder && (() => {
        const needsInstall =
          scheduleOrder.requiresInstallation !== undefined
            ? Boolean(scheduleOrder.requiresInstallation)
            : scheduleOrder.orderType === 'package_order';
        const isPickup = scheduleOrder.fulfilmentType === 'BRANCH_PICKUP';
        return (
          <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
            <form
              onSubmit={handleScheduleDelivery}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
            >
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {needsInstall
                  ? `Schedule Delivery & Installation · ${scheduleOrder.orderNumber}`
                  : isPickup
                    ? `Schedule Branch Pickup · ${scheduleOrder.orderNumber}`
                    : `Schedule Delivery · ${scheduleOrder.orderNumber}`}
              </h3>
              <div className="text-xs space-y-3 text-slate-700 dark:text-slate-300">
                <div>
                  <label className="block font-semibold mb-1">
                    {isPickup ? 'Branch Collection Date' : 'Delivery Date'}
                  </label>
                  <input
                    required
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                  />
                </div>
                {needsInstall && (
                  <>
                    <div>
                      <label className="block font-semibold mb-1">Installation Date</label>
                      <input
                        required
                        type="date"
                        value={installationDate}
                        onChange={(e) => setInstallationDate(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold mb-1">
                        Assign Field Technician (Optional)
                      </label>
                      <select
                        value={scheduleTechnicianId}
                        onChange={(e) => setScheduleTechnicianId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                      >
                        <option value="">Assign later or dispatch via branch...</option>
                        {staffList
                          .filter((s) => s.active && s.role === 'technician')
                          .map((t) => (
                            <option key={t.uid} value={t.uid}>
                              {t.displayName} ({t.branch || 'Field'})
                            </option>
                          ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
              <div className="flex gap-3">
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="flex-1 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {savingSchedule ? 'Saving...' : 'Confirm Schedule'}
                </button>
                <button
                  type="button"
                  disabled={savingSchedule}
                  onClick={() => {
                    setScheduleOrder(null);
                    setScheduleTechnicianId('');
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        );
      })()}

      {/* Standalone Maintenance / Inspection / Repair Job Assignment Modal */}
      {showStandaloneServiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateStandaloneServiceJob}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                Assign Field Service / Maintenance Job
              </h3>
              <button
                type="button"
                onClick={() => setShowStandaloneServiceModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">Assign Active Technician *</label>
                <select
                  required
                  value={serviceJobForm.technicianProfileId}
                  onChange={(e) =>
                    setServiceJobForm((p) => ({ ...p, technicianProfileId: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="">Select Technician...</option>
                  {staffList
                    .filter((s) => s.active && s.role === 'technician')
                    .map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.displayName} ({t.branch || 'Operations'})
                      </option>
                    ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Service Type *</label>
                  <select
                    value={serviceJobForm.serviceType}
                    onChange={(e) =>
                      setServiceJobForm((p) => ({
                        ...p,
                        serviceType: e.target.value as 'INSTALLATION' | 'MAINTENANCE' | 'INSPECTION' | 'REPAIR',
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="MAINTENANCE">Maintenance</option>
                    <option value="INSPECTION">Site Inspection</option>
                    <option value="REPAIR">Repair / Diagnostics</option>
                    <option value="INSTALLATION">Installation</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Scheduled Date *</label>
                  <input
                    required
                    type="date"
                    value={serviceJobForm.scheduledDate}
                    onChange={(e) =>
                      setServiceJobForm((p) => ({ ...p, scheduledDate: e.target.value }))
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Customer Full Name *</label>
                <input
                  required
                  value={serviceJobForm.customerName}
                  onChange={(e) =>
                    setServiceJobForm((p) => ({ ...p, customerName: e.target.value }))
                  }
                  placeholder="Customer full name"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-semibold mb-1">Customer Phone *</label>
                  <input
                    required
                    type="tel"
                    value={serviceJobForm.customerPhone}
                    onChange={(e) =>
                      setServiceJobForm((p) => ({ ...p, customerPhone: e.target.value }))
                    }
                    placeholder="08031234567"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Branch</label>
                  <select
                    value={serviceJobForm.branch}
                    onChange={(e) => setServiceJobForm((p) => ({ ...p, branch: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    {activeBranches.map((br) => (
                      <option key={br.id} value={br.name}>
                        {br.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Site Address *</label>
                <input
                  required
                  value={serviceJobForm.siteAddress}
                  onChange={(e) =>
                    setServiceJobForm((p) => ({ ...p, siteAddress: e.target.value }))
                  }
                  placeholder="House number, street, city"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Dispatch Instructions</label>
                <textarea
                  rows={2}
                  value={serviceJobForm.notes}
                  onChange={(e) => setServiceJobForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Describe inverter fault, battery check, or panel cleaning details..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={savingServiceJob}
                className="flex-1 py-2.5 rounded-lg bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {savingServiceJob ? 'Assigning...' : 'Assign Job to Technician'}
              </button>
              <button
                type="button"
                onClick={() => setShowStandaloneServiceModal(false)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Super Admin Override Modal */}
      {overrideOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSuperAdminOverride}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-700 max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-bold text-sm">
              <ShieldAlert className="w-5 h-5 shrink-0" />
              Super Admin Authorised Delivery Override
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Order <strong>{overrideOrder.orderNumber}</strong> has an outstanding balance of{' '}
              <strong>{formatNgn(overrideOrder.outstandingBalanceNgn)}</strong>. All overrides are
              permanently recorded in the Audit Log.
            </p>
            <textarea
              required
              minLength={10}
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Enter written management justification (minimum 10 characters)..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
            />
            <div className="flex gap-3">
              <button
                type="submit"
                disabled={savingOverride}
                className="flex-1 py-2.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 disabled:opacity-60 cursor-pointer"
              >
                {savingOverride ? 'Authorizing...' : 'Authorize Override'}
              </button>
              <button
                type="button"
                disabled={savingOverride}
                onClick={() => setOverrideOrder(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Refund Resolution Modal (Accounts & Super Admin) */}
      {resolvingRefund && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-rose-700 dark:text-rose-400 font-bold text-sm">
                <RotateCcw className="w-5 h-5 shrink-0" />
                Process Customer Refund · {resolvingRefund.orderNumber}
              </div>
              <button
                type="button"
                disabled={savingRefundDecision}
                onClick={() => setResolvingRefund(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close refund modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 text-xs space-y-1.5 text-slate-700 dark:text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Customer: <strong className="text-slate-900 dark:text-slate-100">{resolvingRefund.customerName}</strong> ({resolvingRefund.customerPhone})
                </span>
                <span className="font-mono-num font-bold text-rose-700 dark:text-rose-400">
                  {formatNgn(resolvingRefund.amountRequestedNgn)}
                </span>
              </div>
              <div>
                Bank Payout: <strong className="text-slate-900 dark:text-slate-100">{resolvingRefund.bankName}</strong> ·{' '}
                <span className="font-mono-num">{resolvingRefund.accountNumber}</span> ({resolvingRefund.accountName})
              </div>
              <div className="pt-1 border-t border-slate-200 dark:border-slate-700">
                <span className="font-semibold text-slate-900 dark:text-slate-100">Customer Reason:</span>{' '}
                {resolvingRefund.reason}
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Refund Transfer Reference (when approving payout)
                </label>
                <input
                  value={refundDecisionRef}
                  onChange={(e) => setRefundDecisionRef(e.target.value)}
                  placeholder="e.g., NIP-REF-20261201-8842"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Accounts / Management Notes
                </label>
                <textarea
                  rows={3}
                  value={refundDecisionNotes}
                  onChange={(e) => setRefundDecisionNotes(e.target.value)}
                  placeholder="Enter payout confirmation note or reason for declining..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5 pt-1">
              <button
                type="button"
                disabled={savingRefundDecision}
                onClick={() => handleResolveRefund('REFUNDED')}
                className="flex-1 py-2.5 px-3 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {savingRefundDecision ? 'Processing...' : 'Approve & Mark Refunded'}
              </button>
              <button
                type="button"
                disabled={savingRefundDecision}
                onClick={() => handleResolveRefund('DECLINED')}
                className="flex-1 py-2.5 px-3 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {savingRefundDecision ? 'Processing...' : 'Decline Refund'}
              </button>
              <button
                type="button"
                disabled={savingRefundDecision}
                onClick={() => setResolvingRefund(null)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Super-Admin-Only Permanent User Account Deletion Confirmation Modal */}
      {isSuperAdmin && deleteUserTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleDeleteUser}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/70 max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                Permanently Delete User Account
              </div>
              <button
                type="button"
                disabled={Boolean(deletingUserUid)}
                onClick={() => {
                  setDeleteUserTarget(null);
                  setDeleteUserModalError('');
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close delete user modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 p-3.5 text-xs space-y-1 text-red-950 dark:text-red-200">
              <p className="font-bold">
                This action is permanent and cannot be undone.
              </p>
              <p>
                It records an immutable audit entry and permanently deletes this user&apos;s
                database profile, saved addresses, and Supabase sign-in credentials.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 text-xs space-y-1 text-slate-700 dark:text-slate-300">
              <div>
                Name:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {deleteUserTarget.displayName || 'Unnamed User'}
                </strong>
              </div>
              <div>
                Email:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {deleteUserTarget.email || 'Phone-only account (no email)'}
                </strong>
              </div>
              <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                User ID: {deleteUserTarget.uid}
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Deletion Reason (logged to audit trail)
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={deleteUserReason}
                  onChange={(e) => setDeleteUserReason(e.target.value)}
                  placeholder="e.g., Duplicate customer account requested by customer"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Type <span className="font-mono-num font-bold text-red-700 dark:text-red-400">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={deleteUserTypedConfirm}
                  onChange={(e) => setDeleteUserTypedConfirm(e.target.value)}
                  placeholder="DELETE"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono-num text-base sm:text-sm"
                />
              </div>
            </div>

            {deleteUserModalError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-semibold">
                {deleteUserModalError}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="submit"
                disabled={
                  Boolean(deletingUserUid) ||
                  deleteUserReason.trim().length < 3 ||
                  deleteUserTypedConfirm.trim() !== 'DELETE'
                }
                className="flex-1 py-2.5 px-3 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {deletingUserUid ? 'Deleting Account...' : 'Permanently Delete Account'}
              </button>
              <button
                type="button"
                disabled={Boolean(deletingUserUid)}
                onClick={() => {
                  setDeleteUserTarget(null);
                  setDeleteUserModalError('');
                }}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Super-Admin-Only Permanent Test Order Deletion Confirmation Modal */}
      {isSuperAdmin && deleteOrderTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleDeleteOrder}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-red-200 dark:border-red-900/70 max-w-lg w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-red-700 dark:text-red-400 font-bold text-sm">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                Permanently Delete Test Order
              </div>
              <button
                type="button"
                disabled={Boolean(deletingOrderId)}
                onClick={() => {
                  setDeleteOrderTarget(null);
                  setDeleteOrderModalError('');
                }}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close delete order modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 p-3.5 text-xs space-y-1 text-red-950 dark:text-red-200">
              <p className="font-bold">
                Only this specific order and its linked child records will be permanently removed.
              </p>
              <p>
                An immutable audit entry (actor, order number, amount, status, and reason) is
                recorded before deletion.
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 p-3.5 text-xs space-y-1 text-slate-700 dark:text-slate-300">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Order:{' '}
                  <strong className="font-mono-num text-slate-900 dark:text-slate-100">
                    {deleteOrderTarget.orderNumber}
                  </strong>
                </span>
                <span className="font-mono-num font-bold text-slate-900 dark:text-slate-100">
                  {formatNgn(deleteOrderTarget.totalAmountNgn)}
                </span>
              </div>
              <div>
                Customer:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {deleteOrderTarget.customerName}
                </strong>{' '}
                ({deleteOrderTarget.customerEmail})
              </div>
              <div>
                Status:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {formatOrderStatusLabel(deleteOrderTarget.orderStatus)}
                </strong>{' '}
                · Paid:{' '}
                <span className="font-mono-num font-semibold">
                  {formatNgn(deleteOrderTarget.amountPaidNgn)}
                </span>
              </div>
              <div className="font-mono-num text-[11px] text-slate-500 dark:text-slate-400">
                Order ID: {deleteOrderTarget.id}
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Deletion Reason (logged to audit trail)
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={deleteOrderReason}
                  onChange={(e) => setDeleteOrderReason(e.target.value)}
                  placeholder="e.g., Pre-launch test order cleanup"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Type <span className="font-mono-num font-bold text-red-700 dark:text-red-400">DELETE</span> to confirm
                </label>
                <input
                  type="text"
                  required
                  autoComplete="off"
                  value={deleteOrderTypedConfirm}
                  onChange={(e) => setDeleteOrderTypedConfirm(e.target.value)}
                  placeholder="DELETE"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono-num text-base sm:text-sm"
                />
              </div>
            </div>

            {deleteOrderModalError && (
              <div className="rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 px-3 py-2 text-xs text-red-700 dark:text-red-300 font-semibold">
                {deleteOrderModalError}
              </div>
            )}

            <div className="flex gap-3 pt-1">
              <button
                type="submit"
                disabled={
                  Boolean(deletingOrderId) ||
                  deleteOrderReason.trim().length < 3 ||
                  deleteOrderTypedConfirm.trim() !== 'DELETE'
                }
                className="flex-1 py-2.5 px-3 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {deletingOrderId ? 'Deleting Order...' : 'Permanently Delete Order'}
              </button>
              <button
                type="button"
                disabled={Boolean(deletingOrderId)}
                onClick={() => {
                  setDeleteOrderTarget(null);
                  setDeleteOrderModalError('');
                }}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Super-Admin-Only Responsive Header Slideshow Banner Modal */}
      {showBannerModal && editingBanner && isSuperAdmin && (() => {
        const bannerMode = editingBanner.displayMode || 'text_banner';
        return (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveBanner}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Edit Header Slideshow Banner (Canva 1600 × 200 / 1200 × 150 px)
              </h3>
              <button
                type="button"
                disabled={savingBanner}
                onClick={() => setShowBannerModal(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Close banner modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Banner Display Mode Toggle */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3 space-y-2">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Banner Display Style
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setEditingBanner({ ...editingBanner, displayMode: 'image_only' })
                  }
                  className={`px-3 py-2.5 rounded-lg border font-bold text-left transition-colors cursor-pointer ${
                    bannerMode === 'image_only'
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div>Clean Graphic Image Only</div>
                  <div className={`text-[11px] font-normal mt-0.5 ${bannerMode === 'image_only' ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    Pure uploaded design — zero color tint, blur, or text overlay
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditingBanner({ ...editingBanner, displayMode: 'text_banner' })
                  }
                  className={`px-3 py-2.5 rounded-lg border font-bold text-left transition-colors cursor-pointer ${
                    bannerMode === 'text_banner'
                      ? 'border-emerald-700 bg-emerald-700 text-white'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div>Text &amp; Theme Banner</div>
                  <div className={`text-[11px] font-normal mt-0.5 ${bannerMode === 'text_banner' ? 'text-emerald-100' : 'text-slate-500 dark:text-slate-400'}`}>
                    Type headline, subtitle, CTA button &amp; theme color here
                  </div>
                </button>
              </div>
            </div>

            {/* Live Responsive Full-Width Banner Preview */}
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Live Responsive Banner Preview (full-width unclipped aspect — e.g. 1002 × 150 or 1600 × 200 px)
              </div>
              {bannerMode === 'image_only' ? (
                editingBanner.imageUrl ? (
                  <div className="w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900">
                    <img
                      src={editingBanner.imageUrl}
                      alt={editingBanner.title || 'Clean banner preview'}
                      className="w-full h-auto object-contain block"
                    />
                  </div>
                ) : (
                  <div className="w-full min-h-[64px] rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center text-center px-3 py-4 text-xs text-slate-500 dark:text-slate-400">
                    Upload your banner graphic below (1002 × 150, 1200 × 150, or 1600 × 200 px)
                  </div>
                )
              ) : (
                <div
                  className={`relative w-full aspect-[8/1] rounded-xl overflow-hidden flex items-center justify-between gap-3 px-4 py-2 text-white ${
                    editingBanner.themeVariant === 'orange'
                      ? 'bg-gradient-to-r from-amber-700 via-orange-600 to-amber-700'
                      : editingBanner.themeVariant === 'slate'
                        ? 'bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950'
                        : editingBanner.themeVariant === 'teal'
                          ? 'bg-gradient-to-r from-teal-900 via-emerald-800 to-slate-900'
                          : 'bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-900'
                  }`}
                >
                  {editingBanner.imageUrl && (
                    <>
                      <img
                        src={editingBanner.imageUrl}
                        alt={editingBanner.title || 'Banner preview'}
                        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                      />
                      <div className="absolute inset-0 bg-slate-950/60 pointer-events-none" />
                    </>
                  )}
                  <div className="relative z-10 min-w-0 flex items-center gap-2 truncate">
                    <span className="font-bold text-xs sm:text-sm truncate">
                      {editingBanner.title || 'Your Banner Headline'}
                    </span>
                    {editingBanner.subtitle && (
                      <span className="hidden sm:inline text-xs text-white/85 truncate">
                        — {editingBanner.subtitle}
                      </span>
                    )}
                  </div>
                  <span className="relative z-10 shrink-0 px-2.5 py-1 rounded-full bg-white text-slate-900 text-[11px] font-bold">
                    {editingBanner.ctaText || 'Explore'}
                  </span>
                </div>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    {bannerMode === 'image_only'
                      ? 'Canva Banner Graphic * (1600 × 200 or 1200 × 150 px PNG/JPG)'
                      : 'Optional Banner Background Image (1600 × 200 or 1200 × 150 px)'}
                  </label>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Upload High-Res Graphic
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      onChange={async (e) => {
                        const input = e.currentTarget;
                        const file = input.files?.[0];
                        if (!file) return;
                        try {
                          const uploadedUrl = await uploadImageToOffnotStorage(file, {
                            bucket: 'brand-assets',
                            folder: 'banners',
                          });
                          setEditingBanner((prev) =>
                            prev ? { ...prev, imageUrl: uploadedUrl } : prev
                          );
                          showNotice('Banner graphic uploaded to Supabase Storage.');
                        } catch (err) {
                          showError(
                            err instanceof Error ? err.message : 'Unable to upload banner image.'
                          );
                        } finally {
                          input.value = '';
                        }
                      }}
                    />
                  </label>
                </div>
                <input
                  value={editingBanner.imageUrl || ''}
                  onChange={(e) => setEditingBanner({ ...editingBanner, imageUrl: e.target.value })}
                  placeholder="Upload your 1600×200 / 1200×150 Canva graphic above or paste URL"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {bannerMode === 'image_only'
                    ? 'Banner Name / Alt Label (optional, not shown on banner)'
                    : 'Banner Headline *'}
                </label>
                <input
                  required={bannerMode === 'text_banner'}
                  maxLength={160}
                  value={editingBanner.title}
                  onChange={(e) => setEditingBanner({ ...editingBanner, title: e.target.value })}
                  placeholder={
                    bannerMode === 'image_only'
                      ? 'e.g., December Solar Promo Graphic (for screen readers & admin list)'
                      : 'e.g., Solar Promo: Flexible Weekly & Monthly Instalments Available!'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                />
              </div>

              {bannerMode === 'text_banner' && (
                <>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Subtitle / Supporting Detail
                    </label>
                    <input
                      maxLength={200}
                      value={editingBanner.subtitle}
                      onChange={(e) =>
                        setEditingBanner({ ...editingBanner, subtitle: e.target.value })
                      }
                      placeholder="e.g., Visit Dugbe or Dalute Ibadan for genuine Itel, Felicity & Jinko gear."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      CTA Button Text
                    </label>
                    <input
                      required
                      maxLength={60}
                      value={editingBanner.ctaText}
                      onChange={(e) =>
                        setEditingBanner({ ...editingBanner, ctaText: e.target.value })
                      }
                      placeholder="e.g., View Packages"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Theme Gradient Variant
                    </label>
                    <select
                      value={editingBanner.themeVariant || 'emerald'}
                      onChange={(e) =>
                        setEditingBanner({
                          ...editingBanner,
                          themeVariant: e.target.value as BannerSlide['themeVariant'],
                        })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                    >
                      <option value="emerald">Emerald Solar Green</option>
                      <option value="slate">Executive Dark Slate</option>
                      <option value="orange">Warm Promo Orange</option>
                      <option value="teal">Deep Energy Teal</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Click Destination Page
                </label>
                <select
                  value={editingBanner.ctaRoute}
                  onChange={(e) =>
                    setEditingBanner({ ...editingBanner, ctaRoute: e.target.value as PageRoute })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm"
                >
                  <option value="packages">Solar Packages</option>
                  <option value="shop">Shop Storefront</option>
                  <option value="home">Home</option>
                  <option value="how-it-works">How Instalment Works</option>
                  <option value="services">Services &amp; Engineering</option>
                  <option value="about">About Us</option>
                  <option value="contact">Contact Us</option>
                  <option value="policies">Policies</option>
                  <option value="account">My Account</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Slide Sort Order
                </label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={editingBanner.sortOrder}
                  onChange={(e) =>
                    setEditingBanner({ ...editingBanner, sortOrder: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-base sm:text-sm font-mono-num"
                />
              </div>

              <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(editingBanner.isActive)}
                    onChange={(e) =>
                      setEditingBanner({ ...editingBanner, isActive: e.target.checked })
                    }
                    className="accent-emerald-700"
                  />
                  Show this banner slide in the 3-second storefront rotation
                </label>
              </div>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                type="submit"
                disabled={savingBanner}
                className="flex-1 py-2.5 rounded-lg bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                {savingBanner ? 'Saving Banner...' : 'Save Banner Slide'}
              </button>
              <button
                type="button"
                disabled={savingBanner}
                onClick={() => setShowBannerModal(false)}
                className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
        );
      })()}

      {showFlashSaleModal && editingFlashSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveFlashSale}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 max-w-xl w-full p-6 space-y-4 text-slate-900 dark:text-slate-100 my-8"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Zap className="w-5 h-5 text-orange-600" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Flash / Slash Sale Pop-Up Editor
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFlashSaleModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {flashSaleError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-3 text-xs font-semibold text-red-800 dark:text-red-200">
                {flashSaleError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Offer Type</label>
                <select
                  value={editingFlashSale.targetType}
                  onChange={(e) => {
                    const nextType = e.target.value as 'package' | 'product';
                    if (nextType === 'package' && packages[0]) {
                      setEditingFlashSale({
                        ...editingFlashSale,
                        targetType: 'package',
                        targetId: packages[0].id,
                        targetName: packages[0].name,
                        targetImageUrl: packages[0].imageUrl || '',
                        originalPriceNgn: packages[0].priceNgn,
                        flashPriceNgn: Math.round(packages[0].priceNgn * 0.85),
                      });
                    } else if (nextType === 'product' && products[0]) {
                      setEditingFlashSale({
                        ...editingFlashSale,
                        targetType: 'product',
                        targetId: products[0].id,
                        targetName: products[0].name,
                        targetImageUrl: products[0].imageUrl || '',
                        originalPriceNgn: products[0].priceNgn,
                        flashPriceNgn: Math.round(products[0].priceNgn * 0.85),
                      });
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  <option value="package">Solar Package</option>
                  <option value="product">Individual Product</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Target {editingFlashSale.targetType === 'package' ? 'Package' : 'Product'}
                </label>
                <select
                  value={editingFlashSale.targetId}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (editingFlashSale.targetType === 'package') {
                      const pkg = packages.find((p) => p.id === id);
                      if (pkg) {
                        setEditingFlashSale({
                          ...editingFlashSale,
                          targetId: pkg.id,
                          targetName: pkg.name,
                          targetImageUrl: pkg.imageUrl || '',
                          originalPriceNgn: pkg.priceNgn,
                          flashPriceNgn: Math.round(pkg.priceNgn * 0.85),
                        });
                      }
                    } else {
                      const prod = products.find((p) => p.id === id);
                      if (prod) {
                        setEditingFlashSale({
                          ...editingFlashSale,
                          targetId: prod.id,
                          targetName: prod.name,
                          targetImageUrl: prod.imageUrl || '',
                          originalPriceNgn: prod.priceNgn,
                          flashPriceNgn: Math.round(prod.priceNgn * 0.85),
                        });
                      }
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                >
                  {(editingFlashSale.targetType === 'package' ? packages : products).map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({formatNgn(item.priceNgn)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Pop-Up Headline *</label>
                <input
                  required
                  maxLength={160}
                  value={editingFlashSale.title}
                  onChange={(e) =>
                    setEditingFlashSale({ ...editingFlashSale, title: e.target.value })
                  }
                  placeholder="e.g. Weekend Slash Deal — Save ₦250,000 Today"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Badge Label</label>
                <input
                  maxLength={60}
                  value={editingFlashSale.badgeText || ''}
                  onChange={(e) =>
                    setEditingFlashSale({ ...editingFlashSale, badgeText: e.target.value })
                  }
                  placeholder="e.g. SLASH SALE"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Buyer Slot Limit (First Paid) *</label>
                <input
                  required
                  type="number"
                  min={1}
                  max={100}
                  value={editingFlashSale.maxBuyers}
                  onChange={(e) =>
                    setEditingFlashSale({
                      ...editingFlashSale,
                      maxBuyers: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm font-mono-num"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Original Price (₦)</label>
                <input
                  readOnly
                  value={formatNgn(editingFlashSale.originalPriceNgn)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/50 text-sm font-mono-num text-slate-500"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1 text-orange-700 dark:text-orange-400">
                  Slashed Offer Price (₦) *
                </label>
                <input
                  required
                  type="number"
                  min={1}
                  value={editingFlashSale.flashPriceNgn}
                  onChange={(e) =>
                    setEditingFlashSale({
                      ...editingFlashSale,
                      flashPriceNgn: Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-orange-300 dark:border-orange-800 bg-white dark:bg-slate-950 text-sm font-mono-num font-bold"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Optional Expiry Date &amp; Time</label>
                <input
                  type="datetime-local"
                  value={editingFlashSale.endsAt ? editingFlashSale.endsAt.slice(0, 16) : ''}
                  onChange={(e) =>
                    setEditingFlashSale({
                      ...editingFlashSale,
                      endsAt: e.target.value ? new Date(e.target.value).toISOString() : '',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Pop-Up Description *</label>
                <textarea
                  required
                  rows={2}
                  maxLength={1000}
                  value={editingFlashSale.description}
                  onChange={(e) =>
                    setEditingFlashSale({ ...editingFlashSale, description: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingFlashSale.isActive)}
                    onChange={(e) =>
                      setEditingFlashSale({ ...editingFlashSale, isActive: e.target.checked })
                    }
                    className="accent-orange-600"
                  />
                  Show pop-up ad automatically when customers log in
                </label>
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="submit"
                disabled={savingFlashSale}
                className="flex-1 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {savingFlashSale ? 'Saving...' : 'Publish Slash Sale Pop-Up'}
              </button>
              <button
                type="button"
                onClick={() => setShowFlashSaleModal(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {catalogSafetyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-800 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                {catalogSafetyModal.kind === 'delete'
                  ? catalogSafetyModal.totalOrders > 0
                    ? `Archive ${catalogSafetyModal.targetType === 'product' ? 'Product' : 'Package'} Instead?`
                    : `Delete ${catalogSafetyModal.targetType === 'product' ? 'Product' : 'Package'}?`
                  : catalogSafetyModal.kind === 'zero_stock'
                    ? 'Confirm Setting Stock to 0'
                    : `Confirm Archiving ${catalogSafetyModal.targetType === 'product' ? 'Product' : 'Package'}`}
              </h3>
              <button
                type="button"
                disabled={catalogSafetyBusy}
                onClick={() => setCatalogSafetyModal(null)}
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              {catalogSafetyModal.kind === 'delete' ? (
                catalogSafetyModal.totalOrders > 0 ? (
                  <>
                    <strong>{catalogSafetyModal.targetName}</strong> is referenced by existing order
                    history and <strong>cannot be hard-deleted</strong>. Soft-archiving hides it from
                    the storefront while keeping every customer order, receipt, and locked instalment
                    price intact.
                  </>
                ) : (
                  <>
                    No orders reference <strong>{catalogSafetyModal.targetName}</strong>. You can
                    safely archive it (recommended) or permanently delete it.
                  </>
                )
              ) : (
                <>
                  You are about to{' '}
                  <strong>
                    {catalogSafetyModal.kind === 'zero_stock'
                      ? 'set available stock to 0'
                      : 'unpublish (archive)'}
                  </strong>{' '}
                  for <strong>{catalogSafetyModal.targetName}</strong>. Existing locked order prices
                  will remain unchanged, but active orders reference this item:
                </>
              )}
            </p>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-amber-800 dark:text-amber-200">
                  {catalogSafetyModal.activeOrders}
                </div>
                <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  Active Orders
                </div>
              </div>
              <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-red-700 dark:text-red-300">
                  {catalogSafetyModal.activeInstalmentOrders}
                </div>
                <div className="text-[10px] font-semibold text-red-700 dark:text-red-300">
                  Instalment / Unpaid
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5">
                <div className="text-lg font-extrabold font-mono-num text-slate-800 dark:text-slate-200">
                  {catalogSafetyModal.totalOrders}
                </div>
                <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                  Total Orders
                </div>
              </div>
            </div>

            {catalogSafetyModal.sampleOrderNumbers.length > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                Affected order examples: {catalogSafetyModal.sampleOrderNumbers.join(', ')}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={catalogSafetyBusy}
                onClick={() => setCatalogSafetyModal(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Cancel
              </button>

              {catalogSafetyModal.kind === 'delete' ? (
                <>
                  <button
                    type="button"
                    disabled={catalogSafetyBusy}
                    onClick={() =>
                      void archiveCatalogItem(
                        catalogSafetyModal.targetType,
                        catalogSafetyModal.targetId,
                        catalogSafetyModal.targetName
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                  >
                    {catalogSafetyBusy ? 'Archiving...' : 'Archive (Recommended)'}
                  </button>
                  {catalogSafetyModal.totalOrders === 0 && (
                    <button
                      type="button"
                      disabled={catalogSafetyBusy}
                      onClick={() =>
                        void hardDeleteCatalogItem(
                          catalogSafetyModal.targetType,
                          catalogSafetyModal.targetId,
                          catalogSafetyModal.targetName
                        )
                      }
                      className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                    >
                      {catalogSafetyBusy ? 'Deleting...' : 'Delete Permanently'}
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={catalogSafetyBusy}
                  onClick={() => catalogSafetyModal.onConfirmProceed?.()}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  Confirm &amp; Save Change
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {receiptPayment && (
        <ReceiptModal
          payment={receiptPayment}
          order={orders.find((o) => o.id === receiptPayment.orderId) || null}
          orderPayments={payments.filter((p) => p.orderId === receiptPayment.orderId)}
          onClose={() => setReceiptPayment(null)}
        />
      )}
    </div>
  );
}
