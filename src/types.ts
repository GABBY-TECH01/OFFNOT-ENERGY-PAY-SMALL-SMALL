export type {
  DurationRateOption,
  InstalmentPricingConfig,
  ItemInstalmentConfig,
  OrderPricingSnapshot,
} from './shared/instalmentPricing';

export type PageRoute =
  | 'home'
  | 'shop'
  | 'product-detail'
  | 'packages'
  | 'package-detail'
  | 'wishlist'
  | 'how-it-works'
  | 'services'
  | 'about'
  | 'contact'
  | 'policies'
  | 'checkout'
  | 'auth'
  | 'account'
  | 'admin';

export type StoreStatus = 'PRE-LAUNCH' | 'LIVE' | 'PAUSED';
export type WaitlistStatus = 'WAITLIST' | 'ACTIVE';
export type FulfilmentType = 'BRANCH_PICKUP' | 'DELIVERY' | 'INSTALLATION';
export type PaymentVerificationStatus = 'PENDING' | 'PARTIALLY_VERIFIED' | 'VERIFIED' | 'FAILED';

export type ProductCategory =
  | 'Hybrid Inverters'
  | 'Lithium Batteries'
  | 'Tubular Batteries'
  | 'Solar Panels'
  | 'Solar Generators'
  | 'Portable Power Stations'
  | 'Solar Cables'
  | 'Surge Protection Devices'
  | 'Solar Accessories';

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Hybrid Inverters',
  'Lithium Batteries',
  'Tubular Batteries',
  'Solar Panels',
  'Solar Generators',
  'Portable Power Stations',
  'Solar Cables',
  'Surge Protection Devices',
  'Solar Accessories',
];

export type StaffRole =
  | 'super_admin'
  | 'ceo'
  | 'managing_director'
  | 'manager'
  | 'sales_rep'
  | 'sales_staff'
  | 'accounts_staff'
  | 'technician'
  | 'ad_hoc_staff';

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  super_admin: 'Super Admin',
  ceo: 'CEO',
  managing_director: 'Managing Director',
  manager: 'Manager',
  sales_rep: 'Sales Rep',
  sales_staff: 'Sales Staff',
  accounts_staff: 'Accounts Staff',
  technician: 'Technician',
  ad_hoc_staff: 'Ad-hoc Staff',
};

export type AccountPricingType = 'installer' | 'end_user';
export type PaymentFrequency = 'full' | 'monthly' | 'weekly';

export interface StoreBranch {
  id: string;
  name: string;
  label: string;
  address: string;
  phone: string;
  hours?: string;
  lat?: number;
  lng?: number;
  isHeadOffice?: boolean;
}

export interface SocialLinkConfig {
  id: string;
  platform: 'facebook' | 'instagram' | 'tiktok' | 'linkedin' | 'twitter' | 'youtube';
  label: string;
  handle: string;
  url: string;
  enabled: boolean;
}

export type CustomerRegistrationSource =
  | 'SELF_REGISTRATION'
  | 'STAFF_ASSISTED'
  | 'CUSTOMER_REFERRAL'
  | 'WAITLIST'
  | 'LEGACY_MIGRATION';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  phone?: string;
  phoneNormalized?: string;
  accountType?: AccountPricingType;
  installerNetworkJoined?: boolean;
  profileCompleted?: boolean;
  phoneVerified?: boolean;
  registrationSource?: CustomerRegistrationSource;
  registeredByStaffId?: string;
  registeredBranch?: string;
  referralCodeUsed?: string;
  referralCodeId?: string;
  customerReferralCodeId?: string;
  defaultAddress?: string;
  defaultCity?: string;
  defaultState?: string;
  disabled?: boolean;
  suspendedAt?: string;
  suspendedReason?: string;
  waitlistStatus?: WaitlistStatus;
  waitlistJoinedAt?: string;
  launchNotifiedAt?: string;
  launchSmsStatus?: string;
  launchEmailStatus?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SavedAddress {
  id: string;
  userId: string;
  label: string;
  recipientName: string;
  phone: string;
  streetAddress: string;
  city: string;
  state: string;
  landmark?: string;
  lat?: number;
  lng?: number;
  isDefault?: boolean;
  createdAt?: unknown;
}

export interface StaffMember {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  branch?: string;
  active: boolean;
  canRegisterCustomers?: boolean;
  addedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RolePermission {
  role: StaffRole;
  canManageProducts: boolean;
  canManagePackages: boolean;
  canApproveInstalments: boolean;
  canVerifyPayments: boolean;
  canScheduleDelivery: boolean;
  canOverrideDeliveryLock: boolean;
  canManageStaff: boolean;
  canEditSettings: boolean;
  canRegisterCustomers?: boolean;
  canViewAssignedInstallations?: boolean;
  canViewRegistrationReports?: boolean;
  updatedAt?: unknown;
}

export interface CustomerRegistrationAttribution {
  id: string;
  customerProfileId?: string;
  customerName: string;
  customerPhone: string;
  customerPhoneNormalized: string;
  customerEmail?: string | null;
  customerType: AccountPricingType;
  staffProfileId?: string | null;
  staffName: string;
  staffEmail: string;
  staffRole: string;
  branch: string;
  registrationSource: 'STAFF_ASSISTED' | 'CUSTOMER_REFERRAL' | 'SELF_REGISTRATION' | 'WAITLIST';
  referralOwnerType?: 'staff' | 'customer' | null;
  referrerProfileId?: string | null;
  referralCodeUsed?: string | null;
  referralCodeId?: string | null;
  waitlistStatus?: WaitlistStatus | null;
  accountStatus?: string | null;
  activationStatus: 'PENDING_ACTIVATION' | 'ACTIVATED' | 'DUPLICATE_ATTEMPT';
  activatedAt?: string | null;
  notes?: string;
  createdAt?: string;
}

export interface StaffReferralCodeInfo {
  id: string;
  staffProfileId?: string | null;
  staffEmail: string;
  staffName: string;
  staffRole: StaffRole | string;
  branch: string;
  referralCode: string;
  isActive: boolean;
  deactivatedAt?: string | null;
  createdAt?: string;
  shareUrl?: string;
}

export interface StaffReferralPortalStats {
  codeInfo: StaffReferralCodeInfo;
  todayCount: number;
  weekCount: number;
  monthCount: number;
  totalCount: number;
  lastReferralAt?: string | null;
}

export interface CustomerReferralCodeInfo {
  id: string;
  customerProfileId: string | null;
  customerEmail: string | null;
  customerName: string;
  referralCode: string;
  isActive: boolean;
  createdAt?: string;
  shareUrl?: string;
}

export interface CustomerReferralEntry {
  id: string;
  customerName: string;
  waitlistStatus: string;
  createdAt: string;
}

export interface CustomerReferralPortalStats {
  codeInfo: CustomerReferralCodeInfo;
  totalCount: number;
  monthCount: number;
  lastReferralAt?: string | null;
  referrals: CustomerReferralEntry[];
}

export interface StaffReferralPerformanceRow {
  staffKey: string;
  staffProfileId?: string | null;
  staffName: string;
  staffIdentifier: string;
  staffEmail: string;
  staffRole: string;
  branch: string;
  referralCodeId?: string | null;
  referralCode: string;
  codeActive: boolean;
  totalReferrals: number;
  todayReferrals: number;
  weekReferrals: number;
  monthReferrals: number;
  rangeReferrals: number;
  lastReferralDate?: string | null;
}

export interface ProductChangeRequestFieldDiff {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

export interface ProductChangeRequest {
  id: string;
  productId: string | null;
  productName: string;
  productModel?: string;
  requestedByProfileId?: string | null;
  requestedByEmail: string;
  requestedByName: string;
  requestedByRole: string;
  reason: string;
  originalSnapshot: Record<string, unknown>;
  proposedChanges: Record<string, unknown>;
  diffs?: ProductChangeRequestFieldDiff[];
  baseUpdatedAt?: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  reviewedByProfileId?: string | null;
  reviewedByEmail?: string | null;
  reviewedByName?: string | null;
  reviewedByRole?: string | null;
  rejectionReason?: string | null;
  reviewedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface TechnicianJob {
  id: string;
  orderId?: string | null;
  orderNumber?: string | null;
  userId?: string | null;
  packageId?: string | null;
  packageName?: string | null;
  customerName: string;
  customerPhone: string;
  siteAddress: string;
  branch: string;
  serviceType: 'INSTALLATION' | 'MAINTENANCE' | 'INSPECTION' | 'REPAIR';
  scheduledDate?: string | null;
  status: 'LOCKED_UNPAID' | 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  progressPercent: number;
  technicalReport: string;
  notes: string;
  assignedTechnicianProfileId?: string | null;
  assignedTechnicianName?: string;
  completedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface StaffRegistrationSummary {
  staffProfileId: string;
  staffName: string;
  staffEmail: string;
  staffRole: string;
  branch: string;
  totalCount: number;
  dailyCount: number;
  weeklyCount: number;
  monthlyCount: number;
  activatedCount: number;
  pendingCount: number;
  duplicateAttemptCount: number;
}

export interface Product {
  id: string;
  name: string;
  model: string;
  category: ProductCategory;
  description: string;
  specs: string;
  priceNgn: number;
  installerPriceNgn?: number;
  stock: number;
  lowStockThreshold?: number;
  imageUrl?: string;
  galleryImages?: string[];
  warranty?: string;
  allowInstalment?: boolean;
  requiresInstallation?: boolean;
  instalmentConfig?: import('./shared/instalmentPricing').ItemInstalmentConfig | null;
  monthlyMarkupPercent?: number;
  weeklyMarkupPercent?: number;
  isBestSeller?: boolean;
  isPublished: boolean;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SolarPackage {
  id: string;
  name: string;
  capacityKva: string;
  inverterCapacity: string;
  batteryCapacity: string;
  batteryTechnology: string;
  panelQuantity: number;
  panelWattage: string;
  accessoriesIncluded: string;
  installationDetails: string;
  warrantyInfo: string;
  description: string;
  priceNgn: number;
  instalmentSurchargeNgn?: number;
  monthlyMarkupPercent?: number;
  weeklyMarkupPercent?: number;
  loadCapacity?: string;
  imageUrl?: string;
  galleryImages?: string[];
  allowedDurations: number[];
  requiresInstallation?: boolean;
  instalmentConfig?: import('./shared/instalmentPricing').ItemInstalmentConfig | null;
  initialDepositPercent?: number;
  adminChargePercent?: number;
  isFeatured?: boolean;
  isPublished: boolean;
  assignedUserId?: string;
  assignedUserEmail?: string;
  assignedUserName?: string;
  isSpecialCustomerPackage?: boolean;
  specialNote?: string;
  isDemo?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderItem {
  productId: string;
  name: string;
  model: string;
  category: ProductCategory;
  quantity: number;
  unitPriceNgn: number;
  lineTotalNgn: number;
  requiresInstallation?: boolean;
}

export interface InstalmentScheduleItem {
  instalmentNumber: number;
  label: string;
  dueDate: string;
  amountNgn: number;
  status: 'PENDING' | 'AWAITING_VERIFICATION' | 'PAID';
  paidAt?: string;
  paymentReference?: string;
}

export type OrderStatus =
  | 'PENDING_APPROVAL'
  | 'AWAITING_PAYMENT'
  | 'IN_INSTALMENT'
  | 'FULLY_PAID_AWAITING_DELIVERY'
  | 'SCHEDULED_FOR_INSTALLATION'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'REFUND_REQUESTED'
  | 'REFUNDED';

export type ApprovalStatus = 'NOT_REQUIRED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
export type PaymentStatus =
  | 'UNPAID'
  | 'AWAITING_VERIFICATION'
  | 'PARTIALLY_PAID'
  | 'FULLY_PAID'
  | 'REFUNDED';

export type RefundStatus = 'NONE' | 'REQUESTED' | 'APPROVED' | 'REFUNDED' | 'DECLINED';

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  orderType: 'product_order' | 'package_order';
  items?: OrderItem[];
  packageId?: string;
  packageName?: string;
  subtotalNgn: number;
  instalmentSurchargeNgn?: number;
  deliveryFeeNgn?: number;
  installationFeeNgn?: number;
  adminChargeNgn?: number;
  totalAmountNgn: number;
  amountPaidNgn: number;
  outstandingBalanceNgn: number;
  paymentPlan: 'full' | 'instalment';
  paymentFrequency?: PaymentFrequency;
  durationCount?: number;
  durationMonths: number;
  monthlyInstalmentNgn?: number;
  initialDepositNgn?: number;
  approvalStatus: ApprovalStatus;
  approvalNotes?: string;
  approvedBy?: string;
  paymentStatus: PaymentStatus;
  paymentVerificationStatus?: PaymentVerificationStatus;
  orderStatus: OrderStatus;
  deliveryAuthorized: boolean;
  fulfilmentType?: FulfilmentType;
  requiresInstallation?: boolean;
  collectionBranchId?: string;
  collectionBranchName?: string;
  collectionBranchPhone?: string;
  collectionBranchAddress?: string;
  preferredFulfilmentDate?: string;
  siteSurveyNotes?: string;
  primaryReceiptNumber?: string;
  deliveryAddress: string;
  deliveryState?: string;
  deliveryBranch?: string;
  deliveryScheduledDate?: string;
  installationScheduledDate?: string;
  completedAt?: string;
  nextPaymentDueDate?: string;
  schedule?: InstalmentScheduleItem[];
  acceptedPolicyAt: string;
  originalProductPriceNgn?: number;
  approvedServiceChargePercent?: number;
  serviceChargeNgn?: number;
  pricingSnapshot?: import('./shared/instalmentPricing').OrderPricingSnapshot | null;
  overrideApplied?: boolean;
  overrideBy?: string;
  overrideReason?: string;
  refundStatus?: RefundStatus;
  refundAmountNgn?: number;
  refundRequestedAt?: string;
  refundNotes?: string;
  lastReminderSentKey?: string;
  lastReminderSentAt?: string;
  flashSaleId?: string;
  flashSaleDiscountNgn?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PricingRateAuditLog {
  id: string;
  actorProfileId?: string;
  actorEmail: string;
  actorRole: string;
  previousConfig?: import('./shared/instalmentPricing').InstalmentPricingConfig | null;
  newConfig: import('./shared/instalmentPricing').InstalmentPricingConfig;
  changeSummary: string;
  createdAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  receiptNumber: string;
  reference: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  amountNgn: number;
  method: 'paystack' | 'bank_transfer' | 'branch_cash';
  channel?: string;
  status: 'PENDING_VERIFICATION' | 'VERIFIED' | 'FAILED' | 'REFUNDED';
  instalmentNumber?: number;
  verifiedBy?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RefundRequest {
  id: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  amountRequestedNgn: number;
  reason: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  status: 'REQUESTED' | 'APPROVED' | 'REFUNDED' | 'DECLINED';
  adminNotes?: string;
  refundReference?: string;
  processedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BannerSlide {
  id: string;
  title: string;
  subtitle?: string;
  ctaText: string;
  ctaRoute: PageRoute;
  imageUrl?: string;
  themeVariant?: 'emerald' | 'slate' | 'orange' | 'teal';
  displayMode?: 'image_only' | 'text_banner';
  sortOrder: number;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FeaturedSectionConfig {
  id: string;
  key: string;
  label: string;
  imageUrl: string;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  action: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  targetType: string;
  targetId: string;
  details: string;
  reason?: string;
  createdAt?: unknown;
}

export interface Review {
  id: string;
  userId: string;
  customerName: string;
  location: string;
  packageOrProduct: string;
  rating: number;
  quote: string;
  isPublished: boolean;
  createdAt?: unknown;
}

export interface Inquiry {
  id: string;
  name: string;
  email: string;
  phone: string;
  branch?: string;
  serviceType?: string;
  message: string;
  status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED';
  createdAt?: unknown;
}

export interface NotificationLog {
  id: string;
  userId: string;
  recipientEmail?: string;
  recipientPhone?: string;
  type: string;
  title: string;
  message: string;
  channel: 'email' | 'whatsapp' | 'sms' | 'in_app';
  status: 'SENT' | 'QUEUED' | 'LOGGED' | 'FAILED';
  orderId?: string;
  isRead?: boolean;
  readAt?: string;
  createdAt?: unknown;
}

export interface StoreSetting {
  id: string;
  allowedDurations: number[];
  defaultInitialDepositPercent: number;
  defaultAdminChargePercent: number;
  monthlyMarkupPercent?: number;
  weeklyMarkupPercent?: number;
  instalmentPricingConfig?: import('./shared/instalmentPricing').InstalmentPricingConfig;
  deliveryZones?: import('./shared/deliveryZones').DeliveryZoneConfig[];
  minProductInstalmentNgn?: number;
  gracePeriodDays: number;
  autoPaymentReminders?: boolean;
  reminderDaysBeforeDue?: number;
  paymentReminderTemplate?: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankTransferEnabled?: boolean;
  supportPhone?: string;
  supportWhatsApp?: string;
  supportEmail?: string;
  companyTagline?: string;
  socialLinks?: SocialLinkConfig[];
  branches?: StoreBranch[];
  instalmentTerms: string;
  warrantyPolicy: string;
  returnPolicy: string;
  privacyPolicy: string;
  termsAndConditions: string;
  refundReasons?: string[];
  refundPolicySummary?: string;
  storeStatus?: StoreStatus;
  scheduledLaunchDate?: string;
  scheduledLaunchTime?: string;
  scheduledLaunchEnabled?: boolean;
  launchAnnouncement?: string;
  publishedAt?: string;
  publishedBy?: string;
  autoHappyNewMonth?: boolean;
  happyNewMonthMessage?: string;
  lastNewMonthSent?: string;
  logoUrl?: string;
  faviconUrl?: string;
  appIconUrl?: string;
  heroBadgeText?: string;
  heroEyebrowText?: string;
  heroTitleText?: string;
  heroMainImageUrl?: string;
  heroThumbOneUrl?: string;
  heroThumbOneAlt?: string;
  heroThumbTwoUrl?: string;
  heroThumbTwoAlt?: string;
  heroMetricOneLabel?: string;
  heroMetricOneValue?: string;
  heroMetricTwoLabel?: string;
  heroMetricTwoValue?: string;
  heroMetricThreeLabel?: string;
  heroMetricThreeValue?: string;
  autoWhatsAppWelcome?: boolean;
  whatsAppProvider?: 'meta_cloud' | 'termii' | 'webhook';
  whatsAppPhoneNumberId?: string;
  whatsAppSenderId?: string;
  whatsAppWelcomeTemplate?: string;
  updatedAt?: unknown;
}

export interface LaunchAuditLog {
  id: string;
  action: string;
  actorProfileId?: string;
  actorRole: string;
  previousStatus?: string;
  newStatus: string;
  details: string;
  waitlistAffectedCount?: number;
  createdAt?: unknown;
}

export interface LaunchNotificationJob {
  id: string;
  profileId?: string;
  recipientEmail?: string;
  recipientPhone?: string;
  recipientName?: string;
  channel: 'email' | 'sms' | 'whatsapp';
  campaignKey: string;
  status: 'PENDING' | 'SENT' | 'QUEUED' | 'FAILED';
  provider?: string;
  errorMessage?: string;
  attempts: number;
  sentAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FlashSale {
  id: string;
  title: string;
  badgeText?: string;
  description: string;
  targetType: 'package' | 'product';
  targetId: string;
  targetName: string;
  targetImageUrl?: string;
  originalPriceNgn: number;
  flashPriceNgn: number;
  maxBuyers: number;
  claimedCount: number;
  claimedUserIds: string[];
  isActive: boolean;
  status: 'ACTIVE' | 'PAUSED' | 'SOLD_OUT';
  endsAt?: string;
  createdBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export interface GatewayConfig {
  paystackConfigured: boolean;
  paystackSecretPresent: boolean;
  paystackPublicKey: string;
  bankTransferEnabled: boolean;
  deliveryZones?: import('./shared/deliveryZones').DeliveryZoneConfig[];
  emailConfigured: boolean;
  emailProvider?: 'resend' | 'gmail_smtp' | 'smtp' | 'none';
  resendConfigured?: boolean;
  smtpConfigured?: boolean;
  smsConfigured?: boolean;
  whatsappConfigured?: boolean;
  mapsConfigured: boolean;
  supabaseConfigured?: boolean;
  supabaseSecretPresent?: boolean;
  mode: 'sandbox' | 'live';
}
