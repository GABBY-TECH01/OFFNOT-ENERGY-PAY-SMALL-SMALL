# OFFNOT ENERGY — COMPLETE WEBSITE, BUSINESS OPERATIONS & TECHNICAL SYSTEM DOCUMENTATION

**Audited Website:** `https://www.offnotenergy.com`  
**Audit Nature:** Strictly Read-Only Static Codebase & Configuration Audit (No source files, database schemas, environment variables, or external dashboards were modified)  
**Brand Tagline:** *CLEAN ENERGY, STRONGER TOMORROW.*  
**Primary Branches:** Dugbe Branch (Head Office, Ibadan, Oyo State) & Dalute Branch (Ibadan, Oyo State)  

---

## 1. Executive Summary

**OFFNOT ENERGY** is a Nigerian solar energy e-commerce, wholesale/trade distribution, and installation operations platform built to sell individual solar hardware (inverters, lithium and tubular batteries, solar panels, charge controllers, portable power stations, surge protection devices, and accessories) alongside turnkey complete solar power packages.

Unlike standard online stores, the codebase is architected specifically for Nigerian energy financing and anti-fraud operations:

- **Pre-Launch Gate & Waitlist Engine:** While `store_settings.store_status` is set to `'PRE-LAUNCH'`, public visitors see a dedicated Waitlist / Coming Soon landing page (`WaitlistLandingPage.tsx`) featuring a countdown timer, live store launch notification sign-ups, and branch contact cards, while verified `@offnotenergy.com` staff and Super Admin users can sign in seamlessly to test, configure, and operate the live store behind the gate.
- **Pay Once & Flexible Instalment Financing:** Eligible purchases (₦100,000+ individual product carts or complete solar packages) support **Pay Once** (configurable service charge, default `0%`), **Monthly Instalments** (`1–12 months`), and **Weekly Instalments** (`1–52 weeks`) governed by server-validated pricing matrices (`src/shared/instalmentPricing.ts`).
- **Strict Pre-Delivery Payment Completion Policy:** All instalment orders lock fulfilment (`delivery_authorized = false`) until `100%` of the order total has been paid and verified, unless the **Super Admin** executes an audited Delivery Lock Override.
- **Multi-Role Back-Office & Field Workforce:** Built-in role-based portals serve 9 distinct staff roles (`super_admin`, `ceo`, `managing_director`, `manager`, `accounts_staff`, `sales_staff`, `sales_rep`, `technician`, and `ad_hoc_staff`), plus trade pricing for external **Installers/Dealers**.
- **Technology Stack Summary:**
  - **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, Lucide Icons, `@vis.gl/react-google-maps`, locally bundled `@fontsource` fonts (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`).
  - **Backend:** Express.js (`server.ts` + modular `serverPhase2/3/4.ts`, `serverAdminDeletes.ts`, `serverMigrations.ts`, `serverSocialMeta.ts`) hosted as a Vercel Serverless Function (`/api/index.ts`) and paired with 3 optional Supabase Edge Functions (`paystack-initialize`, `paystack-verify`, `paystack-webhook`).
  - **Database, Auth & Storage:** Supabase PostgreSQL with Row-Level Security (RLS) and atomic RPCs (`create_order_atomic`, `claim_flash_sale_slot`, `verify_payment_and_update_order`), Supabase Auth (email/password + Google OAuth), and Supabase Storage (`catalog-images` bucket).
  - **Third-Party Integrations:** Paystack (live card/Paystack Titan/bank checkout), Resend HTTPS API + Nodemailer SMTP/Gmail fallback (emails), Termii & Meta WhatsApp Cloud API (SMS/WhatsApp), Google Maps Platform (Maps + Places Autocomplete gated behind NDPA cookie consent).

---

## 2. Business Model

OFFNOT ENERGY operates a **hybrid B2C + B2B + Field-Assisted Solar Commerce Model** centered in Ibadan, Oyo State, with nationwide logistics:

1. **Direct-to-Consumer (End-User) Retail:** Homeowners and SMEs purchase standalone solar components or complete turnkey solar packages either upfront (**Pay Once**) or through **Weekly / Monthly Instalment Plans**.
2. **Installer & Dealer Wholesale Tier (`account_type = 'installer'`):** Verified solar installers and dealers who join the mandatory OFFNOT ENERGY Installer Network WhatsApp group unlock discounted wholesale pricing (`installerPriceNgn`) on individual products while continuing to receive unified warranty and logistics support.
3. **Risk-Controlled Solar Credit (Zero-Release Until Paid):** To eliminate credit default risk, instalment customers do not receive hardware upon deposit. Every payment reduces their `outstanding_balance_ngn`; only when the balance reaches `₦0` (or upon an exceptional audited Super Admin override) does the order unlock for delivery and installation.
4. **Referral & Field Agent Customer Acquisition:** Staff members (including Ad-Hoc Field Staff and Branch Sales Reps) and existing customers hold unique **5-character alphanumeric referral codes** (e.g., `87YC3`, `K4M9P`) plus personal invite links (`/?ref=...`) and direct in-person assisted onboarding to attribute every new customer to the referring person and branch.
5. **Private Custom Quotes & Urgency Promotions:** Management can assign private **Special Customer Packages** (`isSpecialCustomerPackage` / `assignedUserId`) to specific high-value clients directly inside their dashboard, and run buyer-capped **Flash / Slash Sales** (`flash_sales`) limited to the first `N` paid buyers.
6. **Pre-Launch Waitlist Capture:** Captures early demand with verified email/OTP waitlist onboarding (`WAITLIST` status) and one-click store launch transition (`POST /api/admin/launch-store`) that activates waitlisted profiles and alerts opted-in users.

---

## 3. Products and Services

### 3.1 Individual Solar Products (`/shop` & `ProductDetailPage.tsx`)
Products are grouped across **8 primary categories** (plus dynamic management in `product_categories`):
1. **Solar Inverters** (e.g., hybrid, tubular/lithium compatible inverters)
2. **Lithium Batteries** (LiFePO4 wall-mounted/rack-mounted packs)
3. **Tubular Batteries** (deep-cycle flooded/tall tubular batteries)
4. **Solar Panels** (monocrystalline photovoltaic panels)
5. **Charge Controllers** (MPPT / PWM controllers)
6. **Portable Power Stations**
7. **Surge Protection Devices** (AVS / surge & voltage protectors)
8. **Solar Accessories** (cables, breakers, mounting kits, DC switches)

Each product record (`Product`) maintains:
- **Dual Pricing:** Retail `priceNgn` and trade `installerPriceNgn`.
- **Inventory Tracking:** Live `stock` quantity and `lowStockThreshold` in the `inventory` table.
- **Installation Flag (`requiresInstallation`):** Allows optional `+₦50,000` professional installation selection at checkout for heavy equipment (inverters/panels/batteries).
- **Instalment Controls:** Global `minProductInstalmentNgn` threshold (default `₦100,000`), per-product `allowInstalment` flag, and optional item-level `instalmentConfig` rate overrides.
- **Merchandising Attributes:** `model`, `specs`, `warranty`, `imageUrl`, `galleryImages[]`, `isBestSeller`, `isPublished`, and `isDemo`.

### 3.2 Complete Turnkey Solar Packages (`/packages` & `PackageDetailPage.tsx`)
Turnkey packages bundle matched inverters, battery banks, solar panels, accessories, and **default-included professional installation** (`requiresInstallation = true`, no extra delivery zone fee on package checkouts).
- **Attributes:** `capacityKva`, `inverterCapacity`, `batteryCapacity`, `batteryTechnology`, `panelQuantity`, `panelWattage`, `accessoriesIncluded`, `installationDetails`, `warrantyInfo`, and plain-language `loadCapacity` (*"Can carry..."* appliance examples).
- **Private / Special Packages:** When `isSpecialCustomerPackage` and `assignedUserId` (or `assignedCustomerEmail`) are set, the package is hidden from the public catalog and surfaced exclusively in that customer's dashboard (`CustomerDashboardPage`) and checkout.

### 3.3 Technical & Installation Services (`ServicesPage.tsx`)
Beyond product sales, OFFNOT ENERGY provides:
- Residential, Commercial & Industrial Solar Sizing and Site Surveys (`SITE_SURVEY`)
- Turnkey System Installation (`INSTALLATION`)
- Preventive Maintenance & Solar Health Audits (`MAINTENANCE`)
- Inverter, Battery & Panel Diagnostics/Repair (`REPAIR`)
- **Standalone Service Dispatch:** Management can assign `INSTALLATION`, `MAINTENANCE`, `REPAIR`, or `SITE_SURVEY` jobs directly to field technicians without needing an online product order.

### 3.4 Official Branch Locations (`src/utils/branches.ts` & `store_settings.branches`)
Configured dynamically in `store_settings.branches` with default fallback locations in Ibadan:
- **Dugbe Branch (Head Office):** No 10, Dugbe/Alawo Market Road, Opposite Zenith Bank, Dugbe, Ibadan, Oyo State (`07047053453`, `09018434008`)
- **Dalute Branch:** 1st Floor, Omoniyi Complex, MFM Street, Dalute Junction, Akala Express Way, Ibadan, Oyo State (`09166418061`)

---

## 4. Website Structure and Pages

Routing is handled in `src/App.tsx` via URL query parameters (`/?route=...`) synchronized with `window.history`, `sessionStorage` (`offnot_nav_state_v1`), and clean path fallbacks (`src/utils/seo.ts`):

| Route Key | Page / View Component | Access Gate | Primary Purpose |
| :--- | :--- | :--- | :--- |
| `home` | `WaitlistLandingPage.tsx` (when pre-launch) or `HomePage.tsx` (when live) | Public / Pre-Launch Gate | Brand hero showcase, countdown & waitlist registration when pre-launch; featured categories, packages, best-sellers & branches when live. |
| `shop` | `ShopPage.tsx` | Live store or Staff | Filterable, searchable individual solar catalog with category tiles, sorting, and add-to-cart / quick view. |
| `product-detail` | `ProductDetailPage.tsx` | Live store or Staff | Multi-image gallery, retail vs. installer pricing display, full weekly (1–52w) & monthly (1–12m) instalment preview cards, schedule simulation, cart actions. |
| `packages` | `PackagesPage.tsx` | Live store or Staff | Turnkey solar packages grid with capacity specs and starting weekly/monthly instalment rates. |
| `package-detail` | `PackageDetailPage.tsx` | Live store or Staff | Full system configuration, load-carrying breakdown, plan comparison table, duration selector, and direct package checkout. |
| `wishlist` | `WishlistPage.tsx` | Live store or Staff | Saved individual products & packages persisted locally per user/guest (`CartContext`). |
| `how-it-works` | `HowItWorksPage.tsx` | Live store or Staff | Step-by-step explanation of Pay Once, Weekly/Monthly instalments, pre-delivery full payment rule, and verification workflow. |
| `services` | `ServicesPage.tsx` | Live store or Staff | Technical services, site audits, commercial engineering, and maintenance request links. |
| `about` | `AboutPage.tsx` | Live store or Staff | Company story, mission, Ibadan heritage, quality assurance standards, and Installer Network overview. |
| `contact` | `ContactPage.tsx` | Live store or Staff | Dugbe & Dalute interactive `BranchMap`, direct WhatsApp/phone/email support links, and contact details. |
| `policies` | `PoliciesPage.tsx` | Always Accessible (even Pre-Launch) | Tabbed legal/compliance hub: Instalment Terms, Delivery & Installation, FAQ, Warranty, Returns & Refunds, Privacy Policy (NDPA), Terms & Conditions, Cookie Policy, Accessibility Statement. |
| `checkout` | `CheckoutPage.tsx` | Authenticated / Checkout Flow | Fulfilment picker (Branch Pickup vs. Zone Delivery), optional installation (+₦50k), Pay Once vs. Instalment schedule lock, Paystack / Bank Transfer / Instalment Approval submission. |
| `auth` | `AuthPage.tsx` | Always Accessible | Email/Password Sign-In & Sign-Up, Google OAuth, Password Reset, 18+ age gate, Marketing Opt-In, Account Tier picker, and Referral Code entry. |
| `account` | `CustomerDashboardPage.tsx` | Signed-In Users (redirects to `auth` if guest) | Customer portal: metrics, due alerts, private special packages, referral code card, orders, instalment payment modal, official PDF receipts, refund requests, verified reviews, notifications, saved addresses. |
| `admin` | `AdminDashboardPage.tsx` / `TechnicianDashboard.tsx` / `AdHocStaffDashboard.tsx` | Signed-In Active Staff Only | Role-adaptive internal portal for catalog, inventory, approvals, payments, fulfilment, installations, refunds, customers, staff, referrals, analytics, campaigns, delivery zones, launch gate, and schema audits. |

### Shared Shell & Utility Chrome (`src/components/`)
- **`Header.tsx` & `MobileBottomNav.tsx`:** Responsive navigation bar, dark/light theme toggle (`ThemeContext`), cart drawer badge, wishlist counter, notification unread badge, and mobile sticky 5-tab bar (hidden on `admin`, `checkout`, `auth`).
- **`BannerSlideshow.tsx`:** Rotating promotional strips on `home`, `shop`, `packages`, `contact`, `account` supporting image-only banners or themed gradient text overlays with swipe/arrow navigation.
- **`CookieConsentBanner.tsx`:** NDPA 2023 cookie manager storing consent preferences in `localStorage`; blocks Google Maps JavaScript API and Places Autocomplete from loading unless preference cookies are accepted.
- **`WhatsAppWidget.tsx`, `OfflineIndicator.tsx`, `PWAInstallButton.tsx`:** Floating WhatsApp button, offline network banner, and "OE Pay-Small" PWA installation trigger.

---

## 5. Customer Journey

### Flow A: Pre-Launch Waitlist Registration
1. Visitor opens `offnotenergy.com` while `storeStatus !== 'LIVE'`.
2. `WaitlistLandingPage.tsx` displays the launch countdown, branch details, and waitlist registration form.
3. Visitor enters Full Name, Email, WhatsApp Phone, Account Type (`Enduser` or `Installer/Dealer`), optional Referral Code (`?ref=` auto-captured from URL/storage), confirms 18+ age eligibility, and optionally opts in to marketing updates (`marketingOptIn`).
4. Submitting calls `POST /api/waitlist/send-verification`, which sends a **6-digit verification code** via email (Resend / SMTP) and stores a short-lived HMAC challenge (`waitlist_email_verifications`).
5. Visitor enters the 6-digit code (`POST /api/waitlist/register`), creating/updating their Supabase Auth user + `profiles` record (`waitlist_status = 'WAITLIST'`), logging referral attribution, triggering a welcome WhatsApp/in-app notification, and counting down until launch.

### Flow B: Live Account Sign-Up & Mandatory Onboarding (`AuthPage.tsx` & `App.tsx`)
1. Users can register or sign in using Email + Password or Google OAuth (`AuthContext.tsx`).
2. Every non-staff user missing required profile details (such as a valid 10+ digit WhatsApp number, non-role-title display name, or unconfirmed Installer Network membership for `installer` accounts) is presented with a non-dismissible **Mandatory Customer Onboarding Modal** in `App.tsx`.
3. Referral codes entered during signup or captured via `/?ref=CODE` (`src/utils/referralStorage.ts`) are validated via `POST /api/auth/validate-referral-code` and persisted to `profiles` + `customer_registration_attributions`.

### Flow C: Browsing, Cart & Package Configuration
1. Customers browse individual products or solar packages.
2. Customers logged in as `installer` automatically see `installerPriceNgn` across product cards, details, cart drawer, and checkout.
3. Individual products costing `₦100,000+` (or multiple items totaling `₦100,000+` in `CartDrawer.tsx`) unlock weekly and monthly instalment plans; items under threshold or marked `allowInstalment = false` require Pay Once.
4. Eligible signed-in customers may also encounter a `FlashSaleModal` advertising a buyer-capped slash-sale price (`Claim Slash Price Now`), automatically locking the discounted price on checkout.

### Flow D: Checkout & Atomic Order Placement (`CheckoutPage.tsx`)
1. Customer chooses:
   - **Fulfilment Type:** `BRANCH_PICKUP` (`₦0`, choose Dugbe or Dalute) or `DELIVERY` (selects editable Delivery Zone with live fee from `storeSettings.deliveryZones`, or `₦0` for packages).
   - **Installation:** Included for packages; optional `+₦50,000` toggle for installation-flagged individual products.
   - **Payment Frequency:** `full` (Pay Once), `monthly` (1–12m), or `weekly` (1–52w).
   - **Payment Method (for `Pay Once`):** Online via **Paystack** (`Paystack Titan / Card / Bank`) or **Bank Transfer** (only displayed when `storeSettings.bankTransferEnabled` is `true`, showing official bank account details & requiring transfer reference submission).
2. Submission invokes `POST /api/orders/create` (backed by PostgreSQL `create_order_atomic` RPC), which:
   - Server-verifies real product/package prices, delivery zone fee, installer discount eligibility, flash sale slot availability, and `instalment_pricing_config` service charges.
   - Atomically decrements inventory stock (`inventory.stock_quantity`), inserts the `orders` row with frozen `instalment_pricing_snapshot`, and generates `instalment_plans` + `instalment_payments` due schedules when on instalments.
3. **Branching after order creation:**
   - **Pay Once + Paystack:** Redirects directly to Paystack (`POST /api/payments/paystack/initialize`); returning with `?reference=...` triggers automatic verification in `App.tsx`.
   - **Pay Once + Bank Transfer:** Submits proof (`POST /api/payments/bank-transfer/submit`) as `PENDING_VERIFICATION` for Accounts/Management review.
   - **Instalment Plan:** Created with `approval_status = 'PENDING_APPROVAL'` and `order_status = 'PENDING_APPROVAL'`. Payments unlock once Management approves the plan.

### Flow E: Customer Portal Post-Purchase (`CustomerDashboardPage.tsx`)
- **Make Payments / Part-Payments:** On approved orders with `outstandingBalanceNgn > 0`, customers click **Pay / Part-Pay Instalment** to pay any amount from `Math.min(1000, outstandingBalanceNgn)` up to the full balance via Paystack or (if enabled) Bank Transfer.
- **Official Sealed Receipts:** Every verified payment generates a unique `RCP-*` receipt view (`ReceiptModal.tsx`) supporting formatted browser print / PDF download (`src/utils/receiptPdf.ts`).
- **Cancellations vs. Refunds:** Unpaid orders (`PENDING_APPROVAL` or `AWAITING_PAYMENT` with zero payments/proofs) can be cancelled directly by the customer (restoring inventory). Orders with recorded payments lock direct cancellation and instead offer **Request Refund**, allowing the customer to submit bank refund details (`refund_requests`).
- **Reviews & Personal Referrals:** Customers submit verified reviews (`is_published = false` until approved) and share their personal 5-character referral code (`GET /api/customer/my-referral-code`).

---

## 6. Staff Roles and Permissions

OFFNOT ENERGY enforces a structured **9-role staff hierarchy** defined in `src/types.ts` and `src/shared/staffIdentity.ts`:

| Role ID | Human Label | Portal View | Core Authority & Scope |
| :--- | :--- | :--- | :--- |
| `super_admin` | Super Admin | `AdminDashboardPage` | **Unrestricted supreme authority:** All operational tabs plus exclusive access to Delivery Lock Overrides, Order Deletion (`DELETE /api/admin/orders/:id`), User Account Deletion (`DELETE /api/admin/users/:id`), Tier Toggles (`Enduser <-> Installer`), Pricing Matrix edits (`instalmentPricingConfig`), Delivery Zone Fee Editor, Flash/Slash Sales, Referral Code Shortening, WhatsApp Gateway Credentials/Provider config, Password Reset emails, and Database Schema Audit (`DatabaseMigrationsPanel`). |
| `ceo` | Chief Executive Officer | `AdminDashboardPage` | Full management visibility (`isManagementStaff`): direct catalog/package edits, product proposal approvals, launch control, promotional broadcasts, customer/staff management (excluding Super Admin–only destructive/pricing/settings endpoints where restricted). |
| `managing_director` | Managing Director | `AdminDashboardPage` | Full management visibility (`isManagementStaff`), matching CEO operational capabilities. |
| `manager` | Branch Manager | `AdminDashboardPage` | Management operations (`isManagementStaff`): approvals, fulfilment scheduling, customer/staff visibility, launch & broadcast campaigns, catalog approvals. |
| `accounts_staff` | Accounts / Finance | `AdminDashboardPage` | Payment reconciliation (`verify_payment_and_update_order`), bank transfer verification, manual branch cash/POS entry, FCCPC refund resolution (`approve`/`decline`), automated due payment reminders. |
| `sales_staff` | Sales Staff | `AdminDashboardPage` | Branch-scoped sales & customer operations; when assigned to a specific branch (e.g., Dugbe or Dalute instead of Head Office), orders/customers filter to their branch (`branchFilter`), and catalog updates go through the approval queue (`canProposeCatalogUpdates`). |
| `sales_rep` | Branch Sales Rep | `AdminDashboardPage` | Branch-locked sales operations; cannot directly overwrite live catalog prices/products — edits submit to `product_change_requests` for management review (`ProductApprovalsPanel`); registers field customers with branch attribution. |
| `technician` | Field Technician | `TechnicianDashboard` | Dedicated field-job portal listing only `installation_assignments` belonging to them; updates job progress (`0–100%`), status (`ASSIGNED` -> `IN_PROGRESS` -> `COMPLETED`), and technical site reports. Gains `StaffCustomerRegistrationPanel` **only** if explicitly granted `canRegisterCustomers`. |
| `ad_hoc_staff` | Ad-Hoc Field Staff | `AdHocStaffDashboard` | Dedicated field acquisition portal displaying daily/weekly/monthly target metrics, personal 5-character referral code (`MyReferralCodeCard`), direct customer onboarding form (`StaffCustomerRegistrationPanel`), and list of attributed registrations. |

### Identity & Governance Guards
- **Official Domain Enforcement:** Non–Super Admin staff accounts are validated against the `@offnotenergy.com` domain (`isOfficialStaffEmail` in `src/shared/staffIdentity.ts`).
- **Role Permissions Matrix (`role_permissions`):** Configurable per role by Super Admin via `POST /api/admin/role-permissions` (controlling `canManageProducts`, `canManagePackages`, `canApproveInstalments`, `canVerifyPayments`, `canScheduleDelivery`, `canOverrideDeliveryLock`, `canManageStaff`, `canEditSettings`, `canRegisterCustomers`, `canViewAssignedInstallations`, `canViewRegistrationReports`).
- **Reserved Name Guard:** Customers are blocked from using staff role titles (e.g., `"Super Admin"`, `"CEO"`, `"Manager"`, `"Accountant"`) as their `displayName` (`isReservedRoleDisplayName`).

---

## 7. Installer Ecosystem

The system serves **two completely distinct groups** referred to in solar operations as "installers":

### A. External Trade Buyers — Installer / Dealer Customers (`account_type = 'installer'`)
1. **Signup & Mandatory Network Requirement:** Whether signing up via `AuthPage.tsx`, `WaitlistLandingPage.tsx`, or the post-login onboarding modal in `App.tsx`, any user choosing **"Yes, Installer/Dealer"** is required to open and confirm membership in the official **OFFNOT ENERGY Installer Network WhatsApp Group** (`INSTALLER_WHATSAPP_GROUP_URL`) before proceeding.
2. **Trade Pricing:** Authenticated users with `profile.accountType === 'installer'` automatically receive `product.installerPriceNgn` across `ShopPage`, `ProductDetailPage`, `CartDrawer`, and `CheckoutPage`.
3. **Server-Side Pricing Integrity:** During `POST /api/orders/create`, the backend queries `profiles.account_type` directly in PostgreSQL so retail users cannot spoof installer pricing via client requests.
4. **Admin Tier Control:** Only the Super Admin can manually promote or demote an existing customer between `end_user` and `installer` tiers (`handleToggleCustomerTier`), which writes an `ADMIN_CHANGE_ACCOUNT_TIER` audit log and notifies the user.

### B. Internal Field Technicians (`staffRole = 'technician'`)
1. **Assignment Model:** Operations staff assign `installation_assignments` linked to paid/overridden customer orders (`serviceType = 'INSTALLATION'`) or standalone service visits (`MAINTENANCE`, `REPAIR`, `SITE_SURVEY`) via `POST /api/admin/installations/assign`.
2. **Dedicated Technician Portal (`TechnicianDashboard.tsx`):**
   - Loads assigned jobs via `GET /api/technician/jobs`.
   - Displays customer name, clickable WhatsApp/tel phone number, site address, branch, scheduled date, and order details.
   - Allows technicians to adjust completion percentage (`0%–100%`), transition job status, and submit structured `technicalReport` notes (`POST /api/technician/jobs/update`).
   - Synchronizes completion state back to `installation_bookings` and notifies operations when complete.

---

## 8. Referral System

OFFNOT ENERGY runs a unified dual-source (Staff + Customer) referral and attribution architecture (`serverPhase3.ts`, `202612170001_instalments_approvals_referrals.sql`, `202612200001_short_5char_referral_generators.sql`):

### 8.1 Referral Code Format & Backward Compatibility
- **Standard Format:** Newly generated codes are **5-character uppercase alphanumeric strings** using a non-ambiguous alphabet (`ABCDEFGHJKLMNPQRSTUVWXYZ23456789` — excluding `0`, `O`, `1`, `I`) so codes are short, unambiguous, and easy to type (e.g., `87YC3`, `K4M9P`).
- **Backward Compatibility:** Validation regexes and backend lookups remain case-insensitive and backward-compatible with historical dash-separated codes (`OFF-SUP-87YC3`, `OFF-STF-*`, `OFF-CUS-*`).
- **Super Admin Code Shortening (`POST /api/admin/referral-codes/shorten`):** Enables the Super Admin to shorten any existing legacy staff/admin code in `staff_referral_codes` (or enter a custom 5-char code) to a clean 5-character code while preserving all historical attribution rows in `customer_registration_attributions` (which link primarily by foreign key `referral_code_id` / `staff_profile_id`).

### 8.2 Acquisition & Attribution Channels
1. **Shareable Invite Links (`/?ref=CODE`):** `captureReferralCodeFromUrl()` in `src/utils/referralStorage.ts` intercepts `?ref=`, `?referral=`, or `?code=` from the landing URL and stores it in both `localStorage` and `sessionStorage` so attribution survives page navigation, signup, and email verification.
2. **Manual Code Entry:** Available on `WaitlistLandingPage.tsx`, `AuthPage.tsx`, and the Onboarding Modal in `App.tsx`, validated live via `POST /api/auth/validate-referral-code`.
3. **Direct Staff-Assisted Registration (`StaffCustomerRegistrationPanel.tsx`):** Authorized staff (Sales Reps, Ad-Hoc Staff, Management, and permitted Technicians) can onboard customers directly via `POST /api/staff/register-customer` (with `registration_source = 'staff_direct'`), automatically attributing `registered_by_staff_id`, `registered_branch`, and the staff member's referral code, and sending a setup email + notification to the customer.

### 8.3 Reporting & Self-Service Dashboards
- **`MyReferralCodeCard.tsx`:** Lets staff copy their 5-character code or invite URL; Super Admin sees an extra **"Shorten Code"** control when their code is still >5 characters.
- **`StaffReferralPerformancePanel.tsx` & `RegistrationAnalyticsPanel.tsx`:** Management views per-staff registration counts, branch breakdowns, daily/weekly/monthly conversion trends, and exportable attribution ledgers via `GET /api/admin/registration-analytics` and `GET /api/admin/referral-performance`.
- **Customer Referral Tab (`CustomerDashboardPage.tsx`):** Customers automatically receive a personal 5-char code (`GET /api/customer/my-referral-code`) and can view up to their 5 latest referred friends.

---

## 9. Product and Inventory Management

- **Catalog Tables:** `products` (joined with `inventory` on `product_id`), `solar_packages`, `product_categories`, and `flash_sales`.
- **Direct Edits vs. Branch Approval Queue (`ProductApprovalsPanel.tsx`):**
  - `super_admin`, `ceo`, `managing_director`, and `manager` (`canEditCatalogDirectly`) edit products directly in `products` & `inventory` or via `POST /api/admin/sync-catalog`.
  - Branch `sales_rep` / `sales_staff` (`canProposeCatalogUpdates`) cannot directly mutate live product pricing or visibility; their edits submit to `product_change_requests` (`POST /api/staff/product-change-requests`), where Management inspects a side-by-side field diff (`proposed_changes` vs. current values) and clicks **Approve & Apply** or **Reject** (`POST /api/admin/product-change-requests/:id/decision`).
- **Media Upload & Client Image Optimization:** `src/utils/imageOptimizer.ts` compresses/resizes uploaded product photos, package graphics, hero imagery, and promotional banners on the client before uploading to Supabase Storage (`catalog-images`), with external HTTPS URL support and SVG/XSS sanitization (`sanitize.ts`).
- **Inventory Synchronization:** `create_order_atomic` verifies and decrements `inventory.stock_quantity` at order placement; order cancellations and approved refunds trigger inventory restoration.

---

## 10. Orders and Payments

### 10.1 Order Lifecycle States (`OrderStatus`)
- `PENDING_APPROVAL` (new instalment application awaiting review)
- `AWAITING_PAYMENT` (Pay Once or approved instalment awaiting first payment)
- `IN_INSTALMENT` (partially paid instalment plan)
- `FULLY_PAID_AWAITING_DELIVERY` (100% paid; eligible for dispatch scheduling)
- `SCHEDULED_FOR_INSTALLATION` (delivery/installation scheduled or Super Admin override applied)
- `COMPLETED` (delivered and/or installed)
- `CANCELLED` (cancelled prior to any payment/proof)
- `REJECTED` (instalment application declined by management)
- `REFUND_REQUESTED` -> `REFUNDED` (refund workflow states)

### 10.2 Payment Gateways & Verification Flows
1. **Paystack Online (`card` / `paystack_titan` / `bank_transfer` via Paystack):**
   - Frontend initializes via `POST /api/payments/paystack/initialize` (returns `authorization_url` and stores `offnot_pending_paystack` in `sessionStorage`).
   - Return callback triggers `POST /api/payments/paystack/verify` (server verifies amount in kobo & Paystack status `success`, calls `verify_payment_and_update_order`, issues `RCP-*` receipt, claims flash sale slot if applicable, and sends confirmation notifications).
   - Asynchronous confirmation via `POST /api/webhooks/paystack` validates `x-paystack-signature` using HMAC-SHA512 (`PAYSTACK_SECRET_KEY`) for resilience against browser disconnects.
   - *(Note: Standalone Deno Edge Functions `supabase/functions/paystack-{initialize,verify,webhook}` also exist in the repository as alternate serverless infrastructure, while the live React client calls `/api/payments/paystack/*` on Express.)*
2. **Manual Direct Bank Transfer (`bank_transfer`):**
   - Controlled globally by `storeSettings.bankTransferEnabled` (`false` by default in `DEFAULT_STORE_SETTINGS` to favor automated Paystack verification unless Super Admin enables direct transfers).
   - Customers submit transaction reference (`POST /api/payments/bank-transfer/submit`), creating a `PENDING_VERIFICATION` payment record.
   - Accounts Staff / Management verify against official bank statements (`POST /api/admin/payments/verify` with `action: 'verify' | 'reject'`), logging entries in `payment_verification_audit`.
3. **Branch Cash / POS Manual Entry:**
   - Accounts Staff / Management record in-branch payments directly via `POST /api/admin/payments/verify` (`action: 'manual'`, `method: 'branch_cash' | 'bank_transfer'`).

### 10.3 Official Receipts, Order Deletion & Refunds
- **Sealed Receipts (`ReceiptModal.tsx` & `src/utils/receiptPdf.ts`):** Displays receipt number (`RCP-*`), verified payment gateway channel, timestamps, customer details, itemized order breakdown, and print-to-PDF layout.
- **Pre-Launch Order Cleanup (`DELETE /api/admin/orders/:id` in `serverAdminDeletes.ts`):** Strictly restricted to **Super Admin** (with typed `"DELETE"` + reason modal). Safely cleans up child foreign-key records (`payment_verification_audit`, `refund_requests`, `installation_assignments`, `installation_bookings`, `delivery_records`, `instalment_payments`, `instalment_plans`, `payments`, `notifications`) before deleting the `orders` row and recording an immutable audit entry.
- **FCCPC-Compliant Refund Workflow (`POST /api/admin/refunds/resolve`):** Customers submit bank destination details (`bankName`, `accountNumber`, `accountName`, `reason`) in `CustomerDashboardPage`; Management or Accounts Staff approve (with mandatory NIP/bank transfer reference) or decline (`REFUNDED` / `DECLINED`).

---

## 11. Solar Installation Operations

- **When Installation Applies:** Always included (`requiresInstallation = true`) on Complete Solar Packages; optional (`+₦50,000`) during individual product checkout when any cart item has `requiresInstallation = true`.
- **Payment Gate Enforcement:** Neither delivery (`delivery_records`) nor installation (`installation_bookings` / `installation_assignments`) can be scheduled while `outstandingBalanceNgn > 0`, unless the Super Admin applies an audited Delivery Lock Override (`override_applied = true`, minimum 10-character reason logged to `audit_logs`).
- **Delivery Zones (`src/shared/deliveryZones.ts` & `DeliveryZonesEditorCard.tsx`):**
  - `BRANCH_PICKUP` is locked at `₦0` (Dugbe or Dalute collection).
  - Individual product `DELIVERY` charges the zone fee from `store_settings.delivery_zones` (defaults: Ibadan Metropolis `₦15,000`, Oyo/Ogun/Lagos/Osun Express `₦35,000`, Nationwide Logistics `₦65,000`), editable live by Super Admin via `PUT /api/admin/delivery-zones`. Historical orders preserve their original `deliveryFeeNgn`.
- **Dispatch & Execution:** Management selects fulfilment dates and assigns an active `technician` (`POST /api/admin/installations/assign`). The technician tracks progress (`0–100%`) and files technical reports in `TechnicianDashboard.tsx` until marked `COMPLETED`.

---

## 12. Instalment Payment System

The financing engine is centralized in `src/shared/instalmentPricing.ts` (shared cleanly between frontend calculators and server validation):

- **Eligibility:**
  - **Solar Packages:** Eligible for instalment unless `instalmentConfig.allowInstalment === false`.
  - **Individual Products:** Eligible when item/cart subtotal `>= minProductInstalmentNgn` (default `₦100,000`) and all cart items have `allowInstalment !== false`.
- **Supported Frequencies & Durations:**
  - **Pay Once (`full`):** `1` payment, default `0%` service charge.
  - **Monthly (`monthly`):** Approved durations from `1` to `12` months (`APPROVED_MONTHLY_DURATIONS`).
  - **Weekly (`weekly`):** Approved durations from `1` to `52` weeks (`APPROVED_WEEKLY_DURATIONS`).
- **Service Charge Configuration:** Each duration (`1..12` months and `1..52` weeks) has an independent `active` toggle and `serviceChargePercent` inside `instalment_pricing_config` (with fallback formula in `DEFAULT_INSTALMENT_PRICING_CONFIG` starting at `0%` for full pay, `5%` for 1 month, scaling up to `24%` for 12 months / `24%` for 52 weeks). Super Admin can edit every rate live in Admin Settings or override rates per product/package.
- **Pricing Snapshot & Audit Protection:** On checkout, `create_order_atomic` stores `instalment_pricing_snapshot` (`JSONB`) on the order so future admin rate changes never alter existing customer repayment contracts.
- **Repayment Mechanics:**
  - Orders start with `approval_status = 'PENDING_APPROVAL'` until Management clicks Approve/Reject.
  - Once approved, customers can pay full scheduled amounts or **flexible partial amounts** (minimum `₦1,000`, or the full remaining balance if below `₦1,000`) via Paystack or verified Bank Transfer.
  - `instalment_payments` rows mark `PAID` sequentially as `amount_paid_ngn` covers each due period, updating `next_due_date` automatically.

---

## 13. Customer Management

- **Profile Model (`profiles`):** Stores `id`, `auth_user_id`, `display_name`, `email`, `phone`, `account_type` (`end_user` | `installer`), `installer_network_joined`, `default_city`, `default_state`, `waitlist_status`, `registration_source`, `referral_code_used`, `registered_by_staff_id`, `registered_branch`, `marketing_opt_in`, `marketing_opt_in_at`, `marketing_unsubscribed_at`, `age_confirmed_18_plus`, and `created_at`.
- **Saved Addresses (`saved_addresses`):** Customers manage multiple delivery addresses (backed by Google Places `AddressAutocomplete` when preference cookies are consented) from `CustomerDashboardPage`.
- **Consent & Compliance Controls:**
  - Explicit **18+ age confirmation** checkbox required on `AuthPage.tsx` and `WaitlistLandingPage.tsx`.
  - Unchecked-by-default **Marketing Opt-In** checkbox (`marketing_opt_in`). Promotional broadcasts (`POST /api/notifications/broadcast` and `POST /api/admin/launch-store`) skip every user without active opt-in or with a `marketing_unsubscribed_at` timestamp, and include HMAC-signed one-click unsubscribe links (`GET /api/marketing/unsubscribe`).
- **Super Admin Account Deletion (`DELETE /api/admin/users/:id`):** Safely blocks self-deletion and deletion of other Super Admins, removes or unlinks referencing rows across orders/payments/attributions/assignments/notifications, deletes `profiles` and Supabase Auth user (`auth.users`), and logs an immutable audit event.

---

## 14. Database Architecture

Schema evolution is tracked across **19 versioned SQL migrations** (`supabase/migrations/202612070001` through `202612220002`) plus diagnostic/repair backups in `supabase/backups/` and 5 copy-ready batches in `src/utils/supabaseSchemaSql.ts`.

### Core Tables Overview
| Domain | Tables |
| :--- | :--- |
| **Users & Auth** | `profiles`, `saved_addresses`, `waitlist_email_verifications` |
| **Catalog & Merchandising** | `products`, `inventory`, `product_categories`, `solar_packages`, `flash_sales`, `product_change_requests`, `reviews`, `store_settings` |
| **Orders & Financing** | `orders`, `instalment_plans`, `instalment_payments`, `payments`, `payment_verification_audit`, `refund_requests` |
| **Fulfilment & Operations** | `delivery_records`, `installation_bookings`, `installation_assignments` |
| **Referrals & Attribution** | `staff_referral_codes`, `customer_referral_codes`, `customer_registration_attributions` |
| **Staff, Governance & Comms** | `admin_users`, `role_permissions`, `notifications`, `audit_logs` |

### Key Database Functions & Storage
- **Atomic RPCs:** `create_order_atomic(...)` (stock check + order/schedule creation), `verify_payment_and_update_order(...)` (idempotent payment ledger update + `RCP-*` receipt generation), `claim_flash_sale_slot(...)` (atomic buyer-cap enforcement), `generate_short_referral_code()` (5-char unambiguous generator).
- **RLS Helpers (`SECURITY DEFINER`):** `is_admin_or_staff()`, `is_super_admin()`, `staff_role_for_uid()`.
- **Storage Bucket:** `catalog-images` (public read, staff upload/delete).
- **Schema Integrity Probe:** `DatabaseMigrationsPanel.tsx` + `GET /api/admin/database-migrations` probes live table/column availability read-only (browser SQL execution is intentionally disabled for safety) and flags missing additive columns with exact copy/download SQL blocks.

---

## 15. API and Backend Architecture

The Express server (`server.ts`, ~6,235 lines, supplemented by `serverPhase2.ts`, `serverPhase3.ts`, `serverPhase4.ts`, `serverAdminDeletes.ts`, `serverMigrations.ts`, and `serverSocialMeta.ts`) runs locally via `tsx server.ts` (mounting Vite in middleware mode) and in production on Vercel via `api/index.ts` (`vercel.json` rewrites `/api/*` -> `/api/index.ts`).

### API Endpoint Inventory
- **Public Health, Config & SEO:**
  - `GET /api/health` (gateway configuration readiness booleans — no secret values)
  - `GET /api/public-config` (returns public `VITE_SUPABASE_*` & `VITE_GOOGLE_MAPS_API_KEY`)
  - `GET /api/store/public-launch-state` & `GET /api/store/delivery-zones`
  - `GET /manifest.webmanifest`
- **Waitlist, Auth, Referral Validation & Onboarding:**
  - `POST /api/waitlist/send-verification`, `POST /api/waitlist/register`
  - `POST /api/auth/validate-referral-code`, `POST /api/auth/complete-onboarding`
  - `POST /api/auth/customer-activation/request`, `POST /api/auth/customer-activation/verify` *(backend active; UI `PhoneActivationModal.tsx` currently unwired)*
  - `GET /api/marketing/unsubscribe` (HMAC-signed one-click unsubscribe landing response)
- **Orders & Payments:**
  - `POST /api/orders/create` (server-side price validation + `create_order_atomic`)
  - `POST /api/payments/paystack/initialize`, `POST /api/payments/paystack/verify`, `POST /api/webhooks/paystack`
  - `POST /api/payments/bank-transfer/submit`
- **Customer Self-Service:**
  - `GET /api/customer/my-referral-code`, `POST /api/customer/my-referral-code`
- **Staff, Field & Technician Portals:**
  - `GET /api/staff/my-profile`, `GET /api/staff/my-referral-code`, `POST /api/staff/my-referral-code`
  - `POST /api/staff/register-customer`, `GET /api/staff/registrations`
  - `POST /api/staff/product-change-requests`
  - `GET /api/technician/jobs`, `POST /api/technician/jobs/update`
- **Admin, Accounts & Super Admin Operations:**
  - `POST /api/admin/staff-update`, `GET /api/admin/staff-directory`, `POST /api/admin/role-permissions`
  - `POST /api/admin/payments/verify`, `POST /api/admin/refunds/resolve`
  - `POST /api/admin/installations/assign`, `GET /api/admin/installations`
  - `GET /api/admin/product-change-requests`, `POST /api/admin/product-change-requests/:id/decision`
  - `GET /api/admin/registration-analytics`, `GET /api/admin/referral-performance`
  - `POST /api/admin/referral-codes/shorten`, `PUT /api/admin/delivery-zones`, `POST /api/admin/sync-catalog`
  - `POST /api/admin/launch-store`, `POST /api/admin/test-whatsapp`, `POST /api/admin/test-email`, `POST /api/admin/audit-logs`
  - `POST /api/notifications/send`, `POST /api/notifications/broadcast`
  - `DELETE /api/admin/orders/:id`, `DELETE /api/admin/users/:id`
  - `GET /api/admin/database-migrations`

---

## 16. Email and Notification Systems

### 16.1 Outbound Email Dispatch Pipeline (`server.ts`)
1. **Primary Provider:** **Resend HTTPS API** (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`). Automatically logs errors and falls back to SMTP if Resend rejects or fails.
2. **Secondary Fallback:** **Nodemailer SMTP / Gmail** (`GMAIL_USER` + `GMAIL_APP_PASSWORD`, or custom `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `SMTP_FROM`). Explicitly resolves TLS vs. STARTTLS port mismatches (e.g., port `465` forces implicit TLS `secure: true`, port `587` uses STARTTLS `secure: false`) to prevent SSL record header errors.
3. **Auth Email Templates (`supabase/email-templates/`):** Custom HTML templates for `confirm-signup.html`, `reset-password.html`, `magic-link.html`, and `email-change.html`.
4. **Security Guards:** Every email subject/header is stripped of CR/LF injection characters, HTML content is escaped (`escapeHtml`), and promotional messages attach `List-Unsubscribe` + HMAC-signed unsubscribe URLs.

### 16.2 SMS / WhatsApp & In-App Alerts
- **WhatsApp / SMS Channels (`StoreSettings.whatsAppProvider`):** Supports **Meta WhatsApp Cloud API** (`WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`), **Termii** (`TERMII_API_KEY`, `TERMII_SENDER_ID`), or **Custom Webhook** (`WHATSAPP_WEBHOOK_URL`), testable by Super Admin via `POST /api/admin/test-whatsapp`.
- **In-App Notifications (`notifications` table):** Stores per-user unread alerts (`is_read = false`) driving the Mobile Bottom Nav and Account Dashboard notification badges. Customers can mark individual items or all alerts read (`CustomerDashboardPage.tsx` + `StoreContext.tsx`).
- **Automated Reminders & Monthly Greetings:** `AdminDashboardPage.tsx` contains automated checks for **Payment Reminders** (daily within `reminderDaysBeforeDue`) and **Happy New Month** greetings (`autoHappyNewMonth`, keyed by `YYYY-MM`). *Architectural note: These run client-side when an authorized admin opens the Admin Portal rather than via an independent server cron scheduler.*

---

## 17. Security and Access Control

### Implemented Security Controls
- **Zero Client-Exposed Secrets:** `SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_SECRET_KEY`, `RESEND_API_KEY`, `SMTP_PASS`, `GMAIL_APP_PASSWORD`, `TERMII_API_KEY`, and `WHATSAPP_CLOUD_ACCESS_TOKEN` remain strictly server-side; only public Supabase URL/Anon key and browser Maps key are sent via `/api/public-config`.
- **JWT Verification & Role Enforcement:** Protected `/api/*` endpoints verify Supabase Bearer JWTs via Supabase Admin/Auth (`verifyUserFromRequest`), resolve staff membership and `active` flag from `admin_users` (`verifyAuthorizedStaffFromRequest`), and restrict destructive/pricing/settings endpoints to `verifySuperAdminFromRequest`.
- **Webhook Integrity & Anti-Tampering:** Paystack webhook verifies HMAC-SHA512 signatures (`crypto.timingSafeEqual`); order creation recomputes totals server-side and locks `instalment_pricing_snapshot`; `verify_payment_and_update_order` enforces idempotency on `reference`.
- **Database RLS:** Migrations define row-level policies restricting customer reads/writes to `auth.uid()` while delegating staff privileges to `is_admin_or_staff()` / `is_super_admin()`.
- **Rate Limiting & Sanitization:** Express rate limiters (`rateLimiter` maps) throttle waitlist codes, verification submissions, activation requests, and broadcasts; `src/utils/sanitize.ts` sanitizes URLs, asset sources (blocking SVG `data:` XSS), emails, and phone strings; `express` enforces strict header limits.
- **Privacy & Crawler Protections:** Google Maps JS API is suppressed until `CookieConsentBanner` preferences consent is granted; `public/robots.txt` disallows indexing of `/api/`, `/admin`, `/staff`, `/checkout`, `/account`, `/auth`, and `/wishlist`.

### Identified Architectural Security Nuances
- **Direct Client-Side Writes in Legacy Actions:** While sensitive deletes, payment verifications, refunds, catalog proposals, and order creation have been moved to authenticated server APIs, several actions in `AdminDashboardPage.tsx` (e.g., `handleDecisionApproval`, `handleScheduleDelivery`, `handleMarkCompleted`, `handleSuperAdminOverride`, `handleSeedDemoCatalog`) and `CustomerDashboardPage.tsx` (unpaid order cancel, refund request submission, review submission) still call `supabase.from(...).update/insert` directly from the browser. Their security relies completely on live Supabase RLS policies remaining active and unbroken.

---

## 18. Deployment and Hosting

- **Hosting Platform:** Configured for **Vercel** (`vercel.json`):
  - Rewrites `/api/(.*)` -> `/api/index.ts` (Express serverless adapter, `maxDuration: 30s`, `memory: 1024MB`, `includeFiles: ["dist/index.html", "index.html"]`).
  - Rewrites all non-file SPA paths (`/(.*)`) -> `/index.html` with strict `Cache-Control: no-cache, no-store, must-revalidate` on `index.html`, `/sw.js`, `/dev-sw.js`, and `/manifest.webmanifest`, and `immutable` 1-year caching on `/assets/*`.
- **Scripts (`package.json`):**
  - `dev`: `tsx server.ts` (custom Express + Vite middleware server on port `3000`, HMR WebSockets disabled cleanly in hosted preview)
  - `build`: `vite build` (produces static bundle in `dist/`)
  - `start`: `NODE_ENV=production tsx server.ts`
  - `test`: `npx tsx --test tests/*.test.ts`
  - `lint`: `tsc --noEmit`
- **Environment Variable Contract (`.env.example` — Keys Only, No Values):**
  - `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - `VITE_GOOGLE_MAPS_API_KEY`, `VITE_GOOGLE_MAPS_MAP_ID`
  - `PAYSTACK_SECRET_KEY`, `VITE_PAYSTACK_PUBLIC_KEY`
  - `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `SMTP_FROM`
  - `TERMII_API_KEY`, `TERMII_SENDER_ID`, `WHATSAPP_CLOUD_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_URL`
  - `MARKETING_UNSUBSCRIBE_SECRET`, `APP_URL`, `SUPER_ADMIN_EMAILS`, `SUPER_ADMIN_USER_IDS`, `NODE_ENV`, `PORT`
- **PWA Configuration Status:** `index.html`, `/manifest.webmanifest`, dynamic Blob manifest (`App.tsx`), icons (`/pwa-192x192.png`, `/pwa-512x512.png`, `/pwa-maskable-512x512.png`), and `PWAInstallButton.tsx` (`usePWAInstall.ts`) exist. However, `public/sw.js` and `src/main.tsx` actively **unregister any service workers and purge Cache Storage** so visitors always fetch fresh network bundles.

---

## 19. Current Functionality Assessment

All features below are classified strictly using only the allowed status values: `WORKING`, `PARTIALLY WORKING`, `NOT WORKING`, `DISABLED`, `NOT IMPLEMENTED`, or `NOT VERIFIED`.

| Feature / Subsystem | Classification | Codebase Basis & Qualification |
| :--- | :--- | :--- |
| **SPA Routing, Theme, & Core Storefront UI** | `WORKING` | Complete React 19 + Vite routing, dark/light theme, cart drawer, wishlist, search, and category filters (`App.tsx`, `CartContext.tsx`, `StoreContext.tsx`). |
| **Pre-Launch Waitlist & Store Launch Gate** | `WORKING` | `WaitlistLandingPage.tsx`, countdown, 6-digit email OTP verification, and `POST /api/admin/launch-store` state transition are fully implemented. *(Live SMTP/Resend delivery is `NOT VERIFIED`.)* |
| **Email & Password / Google OAuth Auth** | `PARTIALLY WORKING` | Client & profile sync code is complete (`AuthContext.tsx`, `AuthPage.tsx`), while live Supabase Auth provider keys, Google OAuth redirects, and custom email templates depend on live dashboard settings (`NOT VERIFIED`). |
| **Customer Onboarding Modal (WhatsApp / Installer / Referral)** | `WORKING` | Mandatory post-login onboarding modal in `App.tsx` enforces WhatsApp number, Installer Network confirmation, and optional referral code validation. |
| **Atomic Checkout & Stock Deduction** | `WORKING` | `CheckoutPage.tsx` -> `POST /api/orders/create` -> `create_order_atomic` RPC with server-side rate, delivery zone, and installer tier verification. *(Requires migrations applied on live DB: `NOT VERIFIED`.)* |
| **Paystack Online Checkout, Callback & Webhook** | `PARTIALLY WORKING` | Full Express flow (`initialize`, `verify`, HMAC-SHA512 `webhook`) is implemented and wired; live `PAYSTACK_SECRET_KEY`, live vs. test mode, and webhook dashboard URL are `NOT VERIFIED`. (Duplicate Supabase Edge Functions also exist unused by the frontend.) |
| **Direct Bank Transfer Submission & Verification** | `WORKING` *(Toggle-Gated)* | Implemented end-to-end (`/api/payments/bank-transfer/submit` & `/api/admin/payments/verify`); currently defaults to **off** (`bankTransferEnabled: false`) until enabled by Super Admin in Settings. |
| **Instalment Calculator, Schedule & Approval Gate** | `WORKING` | Shared math (`instalmentPricing.ts`), frozen order pricing snapshots, approval gate, and partial repayments (`min ₦1,000`) are implemented cleanly. |
| **Super Admin Delete User & Delete Order Controls** | `WORKING` | Strict Super Admin JWT checks, typed `"DELETE"` UI confirmations, FK cascade cleanup, and audit logging (`serverAdminDeletes.ts`). |
| **5-Character Referral System & Shortening** | `WORKING` | 5-char unambiguous code generation, legacy code backward compatibility, URL capture, staff onboarding attribution, and Super Admin code shortening endpoint are fully wired. |
| **Editable Delivery Zone Fees** | `WORKING` | `DeliveryZonesEditorCard.tsx` + `PUT /api/admin/delivery-zones` syncs dynamic zone fees to checkout and server order validation without altering past orders. |
| **Marketing Opt-In, Unsubscribe & 18+ Age Gate** | `WORKING` *(Migration-Dependent)* | Checkboxes, fail-closed broadcast opt-in filtering, and HMAC unsubscribe links are implemented; relies on live execution of migration `202612220001` (`NOT VERIFIED`). |
| **Field Technician & Ad-Hoc Staff Portals** | `WORKING` | Dedicated `TechnicianDashboard.tsx` and `AdHocStaffDashboard.tsx` backed by `/api/technician/jobs*` and `/api/staff/*` endpoints. |
| **Branch Sales Rep Product Change Proposals** | `WORKING` | Branch reps submit proposals (`product_change_requests`), and Management diffs/approves them inside `ProductApprovalsPanel.tsx`. |
| **Google Maps & Address Autocomplete** | `PARTIALLY WORKING` | Implemented with NDPA cookie consent gating and quota error handling; live Google Maps API key, billing quota, and Map ID on production domain are `NOT VERIFIED`. |
| **Automated Happy New Month & Payment Reminders** | `PARTIALLY WORKING` | Implemented inside `AdminDashboardPage.tsx`, but executes only client-side when an admin loads the Admin Portal—no unattended backend cron exists. |
| **PWA Installability & Offline Caching** | `PARTIALLY WORKING` / `DISABLED` | Manifest, icons, `usePWAInstall`, and iOS/Android manual install guides are `PARTIALLY WORKING`; Service Worker offline caching is intentionally `DISABLED` via self-unregistering `public/sw.js` and `src/main.tsx` cache clearing (which may prevent native Chrome `beforeinstallprompt` from firing). |
| **Customer Phone Activation Modal (`PhoneActivationModal`)** | `NOT IMPLEMENTED` *(Unwired in UI)* | Backend endpoints `/api/auth/customer-activation/request` and `/verify` exist in `serverPhase3.ts`, and `PhoneActivationModal.tsx` exists on disk, but it is **never imported or rendered** anywhere in `src/`. |
| **Browser-Executed SQL Migrations** | `DISABLED` | Intentionally disabled in `DatabaseMigrationsPanel.tsx` for security; panel probes live schema read-only and exports SQL for manual Supabase SQL Editor execution. |
| **Live Production Runtime (DB Rows, Live Keys, Emails, DNS)** | `NOT VERIFIED` | Cannot be directly observed in a read-only codebase inspection without accessing live Vercel, Supabase, Paystack, Resend/SMTP, Termii, and DNS dashboards. |

---

## 20. Outstanding Issues and Limitations

1. **Orphaned Feature (`PhoneActivationModal.tsx`):** The component and its two Express API routes (`/api/auth/customer-activation/request` & `/verify`) exist in the repository but are not connected to any UI screen.
2. **Offline Caching & PWA Prompt Trade-off:** Because `public/sw.js` and `src/main.tsx` unregister all service workers and purge caches on every boot to prevent stale JS bundles, genuine offline functionality is disabled and Chromium browsers requiring an active fetch-handling service worker will not emit `beforeinstallprompt` (falling back to manual install instructions).
3. **Client-Side Scheduled Campaigns:** `autoHappyNewMonth` and `autoPaymentReminders` depend on an authorized admin signing into `AdminDashboardPage.tsx` on that day/month rather than running automatically on a server cron (e.g., Vercel Cron or Supabase scheduled job).
4. **Mixed Server-API vs. Client-SDK Mutation Architecture:** Order creation, payment verification, refunds, staff management, user/order deletions, and product approvals run through hardened Express routes, while several actions (`handleDecisionApproval`, `handleScheduleDelivery`, `handleMarkCompleted`, `handleSuperAdminOverride`, `handleCancelOrder`, `handleAddAddress`) still call the Supabase JS client directly from the browser and therefore rely strictly on live Supabase RLS policies.
5. **Dual Paystack Server Codebases:** Both Express (`/api/payments/paystack/*`) and Supabase Edge Functions (`supabase/functions/paystack-*`) implement Paystack initialize/verify/webhook logic. Currently only the Express endpoints are invoked by the frontend, creating potential maintenance drift if one is updated without the other.
6. **Manual Additive SQL Migration Dependency:** Newer schema additions (such as `202612220001` for `marketing_opt_in` / `age_confirmed_18_plus` and `202612220002` for `delivery_zones`) include graceful fallback code on missing columns, but full feature compliance (e.g., promotional email broadcasts) remains fail-closed until the SQL scripts are verified/applied in the live Supabase SQL Editor.
7. **Default Seed Fallbacks vs. Live Settings:** `src/utils/seedData.ts` contains legacy/default contact/bank settings placeholders that remain inactive only when overridden by an initialized `store_settings` row in Supabase.
8. **Static HTML Meta & Vite HMR Notes:** Because the storefront is a client-rendered Vite SPA, server-side `serverSocialMeta.ts` handles dynamic OpenGraph rewrites only for specific preview routes/query parameters in Express, and HMR is explicitly disabled in `server.ts` for iframe compatibility.

---

## 21. Complete Technical File Reference

### Root Configuration, Server Entry & Tests
- `package.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `vercel.json`, `.env.example`, `metadata.json`, `index.html`, `walkthrough.md`
- `api/index.ts` — Vercel Serverless wrapper exporting the Express app
- `server.ts` — Core Express server (auth helpers, email/WhatsApp dispatchers, waitlist, Paystack, broadcasts, order creation, Vite dev middleware, static production serving)
- `serverPhase2.ts` — Launch state control, store launch broadcast, waitlist registration/verification, Paystack webhook/init/verify extensions, bank transfer submission
- `serverPhase3.ts` — Staff directory/roles, role permissions, staff-assisted customer onboarding, customer/staff referral code endpoints, technician jobs, analytics, phone activation API
- `serverPhase4.ts` — Branch `product_change_requests` workflow, payment verification & receipt audit (`/api/admin/payments/verify`), FCCPC refund resolution, installation assignment, delivery zones config (`PUT /api/admin/delivery-zones`), referral code shortening
- `serverAdminDeletes.ts` — Audited Super Admin `DELETE /api/admin/orders/:id` and `DELETE /api/admin/users/:id` handlers
- `serverMigrations.ts` — Read-only `/api/admin/database-migrations` schema probe endpoint
- `serverSocialMeta.ts` — Dynamic OpenGraph HTML tag injection for product/package preview links
- `tests/delivery_zones.test.ts`, `tests/phase4_verification.test.ts`, `tests/phase5_migrations_and_access.test.ts` — Unit and security/access integration tests

### Supabase Migrations, Edge Functions, Templates & Backups (`supabase/`)
- `supabase/config.toml` — Local Supabase CLI project config
- `supabase/migrations/202612070001` – `202612220002` (19 SQL files, plus `202612150001_rollback.sql`) — Complete schema, RLS policies, atomic RPCs, indexes, storage policies, referral generators, marketing opt-in, and delivery zones
- `supabase/backups/` — `README.md`, `diagnostic_readonly_schema_audit.sql`, and consolidated repair SQL scripts (`202612180001`, `202612190001`, `202612200001`)
- `supabase/email-templates/` — `confirm-signup.html`, `reset-password.html`, `magic-link.html`, `email-change.html`
- `supabase/functions/` — `deno.json`, `_shared/cors.ts`, `paystack-initialize/index.ts`, `paystack-verify/index.ts`, `paystack-webhook/index.ts`

### Public Assets (`public/`)
- `public/sw.js` — Self-unregistering cache-clearing Service Worker
- `public/robots.txt`, `public/sitemap.xml` — Search crawler rules and indexed routes
- `public/assets/` — Default brand logo/favicon/app icon (`offnot-logo.jpg`, `offnot-favicon.png`, `offnot-app-icon.png`), `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `og-image.jpg`, `favicon*`, plus uploaded catalog/quotation media in `public/assets/aistudio/`

### Frontend Application (`src/`)
- **Entry, Types & Shared Rules:** `src/main.tsx`, `src/App.tsx`, `src/index.css`, `src/types.ts`, `src/lib/supabase.ts`, `src/hooks/usePWAInstall.ts`, `src/shared/deliveryZones.ts`, `src/shared/instalmentPricing.ts`, `src/shared/staffIdentity.ts`
- **State Contexts (`src/context/`):** `AuthContext.tsx`, `StoreContext.tsx`, `CartContext.tsx`, `ThemeContext.tsx`
- **Utilities (`src/utils/`):** `branches.ts`, `branding.ts`, `imageOptimizer.ts`, `instalments.ts`, `receiptPdf.ts`, `referralStorage.ts`, `sanitize.ts`, `seedData.ts`, `seo.ts`, `supabaseSchemaSql.ts`
- **Pages (`src/pages/`):** `WaitlistLandingPage.tsx`, `HomePage.tsx`, `ShopPage.tsx`, `ProductDetailPage.tsx`, `PackagesPage.tsx`, `PackageDetailPage.tsx`, `WishlistPage.tsx`, `HowItWorksPage.tsx`, `ServicesPage.tsx`, `AboutPage.tsx`, `ContactPage.tsx`, `PoliciesPage.tsx`, `CheckoutPage.tsx`, `AuthPage.tsx`, `CustomerDashboardPage.tsx`, `AdminDashboardPage.tsx`
- **Components (`src/components/`):** `Header.tsx`, `Footer.tsx`, `MobileBottomNav.tsx`, `BannerSlideshow.tsx`, `CartDrawer.tsx`, `CatalogCards.tsx`, `CatalogConnectionNotice.tsx`, `ProductVisual.tsx`, `BranchMap.tsx`, `AddressAutocomplete.tsx`, `CookieConsentBanner.tsx`, `WhatsAppWidget.tsx`, `FlashSaleModal.tsx`, `ReceiptModal.tsx`, `ErrorBoundary.tsx`, `OfflineIndicator.tsx`, `PWAInstallButton.tsx`, `SocialLinks.tsx`, `TechnicianDashboard.tsx`, `AdHocStaffDashboard.tsx`, `MyReferralCodeCard.tsx`, `StaffReferralPerformancePanel.tsx`, `StaffCustomerRegistrationPanel.tsx`, `RegistrationAnalyticsPanel.tsx`, `ProductApprovalsPanel.tsx`, `DatabaseMigrationsPanel.tsx`, `DeliveryZonesEditorCard.tsx`, `PhoneActivationModal.tsx` *(unused)*

---

## 22. Glossary of Important Business and Technical Terms

- **Pay Once:** Upfront full-payment option at checkout (default `0%` service charge) that bypasses instalment approval and unlocks immediate fulfilment scheduling upon payment verification.
- **Pre-Delivery Payment Lock (`delivery_authorized`):** Core business safeguard preventing dispatch or installation until `outstandingBalanceNgn === 0`.
- **Super Admin Delivery Override:** Audited exception allowing only the Super Admin (with a logged reason) to authorize delivery/installation before 100% balance completion.
- **Installer / Dealer Tier (`account_type = 'installer'`):** Trade customer classification unlocking wholesale `installerPriceNgn` rates after mandatory confirmation in the OFFNOT ENERGY Installer Network WhatsApp group.
- **Field Technician (`technician` staff role):** Internal OFFNOT ENERGY employee who receives installation, maintenance, repair, or survey jobs in `TechnicianDashboard.tsx`.
- **Special Customer Package:** Private custom solar quotation configured by staff and visible strictly to one assigned customer inside their account.
- **Slash / Flash Sale:** Limited-time discounted offer capped at the first `N` verified paid buyers (`claim_flash_sale_slot` atomic lock).
- **5-Character Referral Code:** Short uppercase alphanumeric code (e.g., `87YC3`) omitting confusing characters (`0/O/1/I`) used to track staff and customer referrals, while preserving compatibility with older `OFF-SUP-*` codes.
- **Paystack Titan:** Automated bank-transfer / virtual account & card payment rail provided via Paystack for instant payment verification and `RCP-*` receipt issuance.
- **RLS (Row-Level Security):** PostgreSQL database rules restricting which users can read or modify specific rows directly from the client SDK.
- **Atomic RPC (`create_order_atomic` / `verify_payment_and_update_order`):** Single-transaction PostgreSQL database procedures preventing stock overselling, race conditions, or double-counted payments.
- **NDPA (Nigeria Data Protection Act 2023):** Data privacy framework addressed by OFFNOT ENERGY's `CookieConsentBanner`, explicit `marketingOptIn`, one-click unsubscribe links, and Privacy Policy.
- **FCCPC (Federal Competition and Consumer Protection Commission):** Nigerian consumer protection body referenced in OFFNOT ENERGY's structured refund policy and reconciliation workflow.

---

## 23. Verification Boundary: Confirmed Codebase Findings vs. Areas Requiring Live/Production Verification

To maintain strict factual accuracy, the table below separates what has been **directly verified inside the codebase** from what **cannot be verified without live production access**:

| Area | Confirmed from Codebase Inspection | Requires Live / Production Verification (`NOT VERIFIED`) |
| :--- | :--- | :--- |
| **Database & Schema** | All 19 SQL migration files, table columns, RPC definitions, RLS policies, and `DatabaseMigrationsPanel` read-only probe queries exist in source control. | Whether every migration (especially `202612180001`–`202612220002`) has been executed in the live Supabase SQL Editor, exact live row counts, and whether live RLS policies match migration scripts. |
| **Store Status & Live Data** | Pre-launch gate logic, fallback defaults (`storeStatus: 'PRE-LAUNCH'`), branch defaults, and delivery zone defaults exist in code. | Current live `store_settings` row values on `https://www.offnotenergy.com` (whether store is currently `PRE-LAUNCH` or `LIVE`, live products/packages, active delivery zone prices, and `bankTransferEnabled` toggle). |
| **Payments (Paystack)** | Express init/verify/HMAC-SHA512 webhook code, atomic ledger updates, and `RCP-*` receipt generation are fully implemented. | Whether Vercel holds live vs. test `PAYSTACK_SECRET_KEY`, whether Paystack Dashboard webhook URL points to `https://www.offnotenergy.com/api/webhooks/paystack`, and live transaction settlement. |
| **Email & SMS/WhatsApp** | Resend primary + Nodemailer SMTP TLS/STARTTLS fallback + Termii/Meta WhatsApp integrations and auth HTML templates are implemented. | Live `RESEND_API_KEY`, verified sender domain DNS (`SPF`/`DKIM`), SMTP credentials, `TERMII_API_KEY`, `WHATSAPP_CLOUD_ACCESS_TOKEN`, and actual inbox deliverability. |
| **Authentication & OAuth** | Email/Password + Google OAuth flows, Super Admin email checks, and `@offnotenergy.com` domain checks are implemented in code. | Live Supabase Authentication settings (Google OAuth Client ID/Secret, allowed redirect URLs, active Auth SMTP settings, live user rows in `auth.users` & `admin_users`). |
| **Google Maps & PWA** | Cookie consent gating (`hasPreferencesConsent()`), `AddressAutocomplete`, `BranchMap`, manifest files, and self-unregistering `sw.js` are confirmed in code. | Live `VITE_GOOGLE_MAPS_API_KEY` billing/HTTP referrer restrictions, `VITE_GOOGLE_MAPS_MAP_ID` availability, and real-device Chromium/iOS PWA install prompt behavior. |
| **Hosting & Security Headers** | `vercel.json` routing, `robots.txt`, `sitemap.xml`, Express rate limiters, and `api/index.ts` wrapper are verified in source files. | Live Vercel environment variables, deployed commit parity, Vercel Analytics/Logs, and live DNS/SSL certificate configuration for `www.offnotenergy.com`. |
