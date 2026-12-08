-- ============================================================================
-- OFFNOT ENERGY — Firebase Firestore to Supabase PostgreSQL Data Migration
-- Generated: 2026-12-08T15:08:17.466Z
-- Source: firebase_firestore_public_catalog
-- Self-Contained & Idempotent: Creates all tables, RLS, RPCs & seeds Firestore catalog
-- ============================================================================

-- ============================================================================
-- OFFNOT ENERGY — COMPLETE SUPABASE SCHEMA + RLS + PAYSTACK RPC SETUP
-- Idempotent: Safe to copy, paste, and run in Supabase SQL Editor anytime
-- ============================================================================

-- ============================================================================
-- OFFNOT ENERGY — Supabase PostgreSQL Schema Migration (Part 1: Tables & Constraints)
-- Non-destructive relational schema preserving existing OFFNOT business logic
-- ============================================================================

create extension if not exists "pgcrypto";

-- Helper trigger function for updated_at timestamps
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $
begin
  new.updated_at = now();
  return new;
end;
$;

-- 1. PROFILES (1:1 with auth.users when signed up, plus nullable firebase_uid for migration continuity)
create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete cascade,
  firebase_uid text unique,
  display_name text not null check (char_length(display_name) between 1 and 120),
  email text not null,
  phone text not null default '',
  account_type text not null default 'end_user' check (account_type in ('end_user', 'installer')),
  installer_network_joined boolean not null default false,
  default_address text not null default '',
  default_city text not null default 'Ibadan',
  default_state text not null default 'Oyo State',
  disabled boolean not null default false,
  suspended_at timestamptz,
  suspended_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_profiles_email_lower on public.profiles (lower(email));

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- 2. SAVED ADDRESSES
create table if not exists public.saved_addresses (
  id text primary key default ('addr_' || replace(gen_random_uuid()::text, '-', '')),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null default 'Home',
  recipient_name text not null,
  phone text not null,
  street_address text not null,
  city text not null,
  state text not null,
  landmark text not null default '',
  lat double precision,
  lng double precision,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_saved_addresses_user on public.saved_addresses (user_id);

-- 3. ADMIN USERS & ROLE PERMISSIONS (RBAC)
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete cascade,
  firebase_uid text unique,
  email text not null,
  display_name text not null,
  role text not null check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff')),
  branch text not null default 'Head Office',
  active boolean not null default true,
  added_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_admin_users_email_lower on public.admin_users (lower(email));

drop trigger if exists trg_admin_users_updated_at on public.admin_users;
create trigger trg_admin_users_updated_at
before update on public.admin_users
for each row execute function public.set_updated_at();

create table if not exists public.role_permissions (
  role text primary key check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff')),
  can_manage_products boolean not null default false,
  can_manage_packages boolean not null default false,
  can_approve_instalments boolean not null default false,
  can_verify_payments boolean not null default false,
  can_schedule_delivery boolean not null default false,
  can_override_delivery_lock boolean not null default false,
  can_manage_staff boolean not null default false,
  can_edit_settings boolean not null default false,
  updated_at timestamptz not null default now()
);

-- 4. CUSTOMERS (Commercial CRM summary synchronized with profiles/orders)
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique not null references public.profiles(id) on delete cascade,
  firebase_uid text unique,
  full_name text not null,
  email text not null,
  phone text not null default '',
  account_type text not null default 'end_user' check (account_type in ('end_user', 'installer')),
  default_address text not null default '',
  city text not null default 'Ibadan',
  state text not null default 'Oyo State',
  total_orders integer not null default 0 check (total_orders >= 0),
  total_spent_ngn bigint not null default 0 check (total_spent_ngn >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_customers_email_lower on public.customers (lower(email));

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
before update on public.customers
for each row execute function public.set_updated_at();

-- 5. PRODUCT CATEGORIES
create table if not exists public.product_categories (
  id text primary key,
  name text not null unique,
  slug text not null unique,
  description text not null default '',
  image_url text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_product_categories_updated_at on public.product_categories;
create trigger trg_product_categories_updated_at
before update on public.product_categories
for each row execute function public.set_updated_at();

-- 6. PRODUCTS
create table if not exists public.products (
  id text primary key default ('prod_' || replace(gen_random_uuid()::text, '-', '')),
  category_id text references public.product_categories(id) on update cascade on delete set null,
  category text not null,
  name text not null,
  model text not null default '',
  description text not null default '',
  specs text not null default '',
  price_ngn bigint not null check (price_ngn >= 0),
  installer_price_ngn bigint not null default 0 check (installer_price_ngn >= 0),
  allow_instalment boolean not null default true,
  monthly_markup_percent numeric(6,2),
  warranty text not null default '',
  image_url text not null default '',
  is_best_seller boolean not null default false,
  is_published boolean not null default true,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_products_published_cat on public.products (is_published, category);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
before update on public.products
for each row execute function public.set_updated_at();

-- 7. INVENTORY (1:1 stock & reservation tracking per product)
create table if not exists public.inventory (
  id uuid primary key default gen_random_uuid(),
  product_id text unique not null references public.products(id) on delete cascade,
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  reserved_quantity integer not null default 0 check (reserved_quantity >= 0),
  low_stock_threshold integer not null default 3 check (low_stock_threshold >= 0),
  warehouse_branch text not null default 'Dugbe Branch, Ibadan',
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_inventory_updated_at on public.inventory;
create trigger trg_inventory_updated_at
before update on public.inventory
for each row execute function public.set_updated_at();

-- 8. SOLAR PACKAGES (Preserves original package price_ngn & enforces max 4-month instalments)
create table if not exists public.solar_packages (
  id text primary key default ('pkg_' || replace(gen_random_uuid()::text, '-', '')),
  name text not null,
  capacity_kva text not null,
  inverter_capacity text not null default '',
  battery_capacity text not null default '',
  battery_technology text not null default '',
  panel_quantity integer not null default 0 check (panel_quantity >= 0),
  panel_wattage text not null default '',
  accessories_included text not null default '',
  installation_details text not null default '',
  warranty_info text not null default '',
  load_capacity text not null default '',
  description text not null default '',
  price_ngn bigint not null check (price_ngn >= 0),
  instalment_surcharge_ngn bigint not null default 0 check (instalment_surcharge_ngn >= 0),
  monthly_markup_percent numeric(6,2),
  allowed_durations integer[] not null default array[1,2,3,4]::integer[],
  initial_deposit_percent numeric(5,2) not null default 0 check (initial_deposit_percent between 0 and 90),
  admin_charge_percent numeric(5,2) not null default 0 check (admin_charge_percent between 0 and 50),
  image_url text not null default '',
  is_featured boolean not null default false,
  is_published boolean not null default true,
  assigned_user_id uuid references public.profiles(id) on delete set null,
  assigned_user_email text,
  assigned_user_name text,
  is_special_customer_package boolean not null default false,
  special_note text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_solar_packages_updated_at on public.solar_packages;
create trigger trg_solar_packages_updated_at
before update on public.solar_packages
for each row execute function public.set_updated_at();

-- 9. ORDERS (Strict max 4-month duration & Pay-Before-Delivery enforcement)
create table if not exists public.orders (
  id text primary key default ('ord_' || replace(gen_random_uuid()::text, '-', '')),
  order_number text not null unique,
  user_id uuid not null references public.profiles(id) on delete restrict,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name text not null,
  customer_email text not null,
  customer_phone text not null default '',
  order_type text not null check (order_type in ('product_order', 'package_order')),
  package_id text references public.solar_packages(id) on delete set null,
  package_name text,
  package_original_price_ngn bigint check (package_original_price_ngn is null or package_original_price_ngn >= 0),
  subtotal_ngn bigint not null check (subtotal_ngn >= 0),
  instalment_surcharge_ngn bigint not null default 0 check (instalment_surcharge_ngn >= 0),
  delivery_fee_ngn bigint not null default 0 check (delivery_fee_ngn >= 0),
  installation_fee_ngn bigint not null default 0 check (installation_fee_ngn >= 0),
  admin_charge_ngn bigint not null default 0 check (admin_charge_ngn >= 0),
  total_amount_ngn bigint not null check (total_amount_ngn > 0),
  amount_paid_ngn bigint not null default 0 check (amount_paid_ngn >= 0 and amount_paid_ngn <= total_amount_ngn),
  outstanding_balance_ngn bigint not null check (outstanding_balance_ngn = total_amount_ngn - amount_paid_ngn),
  payment_plan text not null check (payment_plan in ('full', 'instalment')),
  payment_frequency text not null default 'full' check (payment_frequency in ('full', 'monthly', 'weekly')),
  duration_months integer not null default 1 check (duration_months between 1 and 12),
  initial_deposit_ngn bigint not null default 0 check (initial_deposit_ngn >= 0),
  monthly_instalment_ngn bigint not null default 0 check (monthly_instalment_ngn >= 0),
  is_legacy_migrated boolean not null default false,
  approval_status text not null default 'NOT_REQUIRED' check (approval_status in ('NOT_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED')),
  approval_notes text not null default '',
  approved_by text,
  payment_status text not null default 'UNPAID' check (payment_status in ('UNPAID', 'AWAITING_VERIFICATION', 'PARTIALLY_PAID', 'FULLY_PAID', 'REFUNDED')),
  order_status text not null default 'AWAITING_PAYMENT' check (order_status in ('PENDING_APPROVAL', 'AWAITING_PAYMENT', 'IN_INSTALMENT', 'FULLY_PAID_AWAITING_DELIVERY', 'SCHEDULED_FOR_INSTALLATION', 'COMPLETED', 'CANCELLED', 'REJECTED', 'REFUND_REQUESTED', 'REFUNDED')),
  delivery_authorized boolean not null default false,
  delivery_address text not null default '',
  delivery_state text not null default 'Oyo State',
  delivery_branch text not null default '',
  accepted_policy_at timestamptz not null default now(),
  override_applied boolean not null default false,
  override_by text,
  override_reason text,
  refund_status text not null default 'NONE' check (refund_status in ('NONE', 'REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED')),
  refund_amount_ngn bigint not null default 0 check (refund_amount_ngn >= 0),
  refund_requested_at timestamptz,
  refund_notes text,
  flash_sale_id text,
  flash_sale_discount_ngn bigint not null default 0 check (flash_sale_discount_ngn >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_pay_before_delivery check (
    delivery_authorized = false
    or outstanding_balance_ngn = 0
    or (override_applied = true and char_length(coalesce(override_reason, '')) >= 10)
  )
);

create index if not exists idx_orders_user_created on public.orders (user_id, created_at desc);
create index if not exists idx_orders_status on public.orders (order_status, payment_status);

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
before update on public.orders
for each row execute function public.set_updated_at();

-- 10. ORDER ITEMS
create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id) on delete cascade,
  product_id text references public.products(id) on delete set null,
  product_name text not null,
  model text not null default '',
  category text not null default '',
  quantity integer not null check (quantity > 0),
  unit_price_ngn bigint not null check (unit_price_ngn >= 0),
  line_total_ngn bigint not null check (line_total_ngn >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_order_items_order on public.order_items (order_id);

-- 11. INSTALMENT PLANS (Up to 4 months max, immutable original principal snapshot)
create table if not exists public.instalment_plans (
  id text primary key default ('plan_' || replace(gen_random_uuid()::text, '-', '')),
  order_id text unique not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  original_principal_ngn bigint not null check (original_principal_ngn >= 0),
  markup_percent numeric(6,2) not null default 0 check (markup_percent >= 0),
  markup_amount_ngn bigint not null default 0 check (markup_amount_ngn >= 0),
  total_payable_ngn bigint not null check (total_payable_ngn > 0),
  duration_months integer not null check (duration_months between 1 and 12),
  initial_deposit_ngn bigint not null default 0 check (initial_deposit_ngn >= 0),
  monthly_amount_ngn bigint not null default 0 check (monthly_amount_ngn >= 0),
  amount_paid_ngn bigint not null default 0 check (amount_paid_ngn >= 0),
  remaining_balance_ngn bigint not null check (remaining_balance_ngn >= 0),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'COMPLETED', 'CANCELLED', 'DEFAULTED')),
  is_legacy_migrated boolean not null default false,
  next_due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_instalment_plans_user on public.instalment_plans (user_id);

drop trigger if exists trg_instalment_plans_updated_at on public.instalment_plans;
create trigger trg_instalment_plans_updated_at
before update on public.instalment_plans
for each row execute function public.set_updated_at();

-- 12. INSTALMENT PAYMENTS (Individual monthly milestone rows, max 4 instalments)
create table if not exists public.instalment_payments (
  id text primary key default ('inst_' || replace(gen_random_uuid()::text, '-', '')),
  plan_id text not null references public.instalment_plans(id) on delete cascade,
  order_id text not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  instalment_number integer not null check (instalment_number between 1 and 52),
  label text not null,
  due_date date not null,
  amount_due_ngn bigint not null check (amount_due_ngn >= 0),
  amount_paid_ngn bigint not null default 0 check (amount_paid_ngn >= 0),
  status text not null default 'PENDING' check (status in ('PENDING', 'AWAITING_VERIFICATION', 'PAID', 'FAILED')),
  paid_at timestamptz,
  payment_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plan_id, instalment_number)
);

create index if not exists idx_instalment_payments_order on public.instalment_payments (order_id, instalment_number);

drop trigger if exists trg_instalment_payments_updated_at on public.instalment_payments;
create trigger trg_instalment_payments_updated_at
before update on public.instalment_payments
for each row execute function public.set_updated_at();

-- 13. PAYMENT TRANSACTIONS (Immutable audit trail + unique reference preventing duplicates)
create table if not exists public.payment_transactions (
  id text primary key default ('pay_' || replace(gen_random_uuid()::text, '-', '')),
  receipt_number text not null unique,
  reference text not null unique,
  paystack_transaction_id text unique,
  order_id text not null references public.orders(id) on delete restrict,
  order_number text not null,
  user_id uuid not null references public.profiles(id) on delete restrict,
  customer_name text not null,
  customer_email text not null,
  amount_ngn bigint not null check (amount_ngn > 0),
  amount_kobo bigint not null check (amount_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  method text not null check (method in ('paystack', 'bank_transfer', 'branch_cash', 'flutterwave')),
  channel text not null default 'online',
  gateway_status text not null default 'initiated',
  status text not null default 'INITIATED' check (status in ('INITIATED', 'PENDING_VERIFICATION', 'VERIFIED', 'FAILED', 'REFUNDED')),
  instalment_number integer not null default 1 check (instalment_number between 1 and 52),
  verified_by text,
  verified_at timestamptz,
  raw_gateway_payload jsonb,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payment_tx_order on public.payment_transactions (order_id, created_at desc);
create index if not exists idx_payment_tx_user on public.payment_transactions (user_id, created_at desc);

drop trigger if exists trg_payment_transactions_updated_at on public.payment_transactions;
create trigger trg_payment_transactions_updated_at
before update on public.payment_transactions
for each row execute function public.set_updated_at();

-- Paystack webhook idempotency table
create table if not exists public.paystack_webhook_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  event_type text not null,
  reference text not null,
  payload jsonb not null,
  processed_at timestamptz not null default now()
);

-- 14. DELIVERY RECORDS (Strict Pay-Before-Delivery lock)
create table if not exists public.delivery_records (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  recipient_name text not null,
  recipient_phone text not null default '',
  delivery_address text not null,
  delivery_state text not null default 'Oyo State',
  branch text not null default '',
  status text not null default 'LOCKED_UNPAID' check (status in ('LOCKED_UNPAID', 'READY_FOR_DISPATCH', 'DISPATCHED', 'DELIVERED', 'CANCELLED')),
  scheduled_date date,
  dispatched_at timestamptz,
  delivered_at timestamptz,
  tracking_notes text not null default '',
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_delivery_records_updated_at on public.delivery_records;
create trigger trg_delivery_records_updated_at
before update on public.delivery_records
for each row execute function public.set_updated_at();

-- 15. INSTALLATION BOOKINGS (Strict Pay-Before-Delivery lock)
create table if not exists public.installation_bookings (
  id uuid primary key default gen_random_uuid(),
  order_id text unique not null references public.orders(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete restrict,
  package_id text references public.solar_packages(id) on delete set null,
  scheduled_date date,
  engineer_name text not null default '',
  engineer_phone text not null default '',
  status text not null default 'LOCKED_UNPAID' check (status in ('LOCKED_UNPAID', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  notes text not null default '',
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_installation_bookings_updated_at on public.installation_bookings;
create trigger trg_installation_bookings_updated_at
before update on public.installation_bookings
for each row execute function public.set_updated_at();

-- Pay-Before-Delivery Enforcement Trigger for delivery_records & installation_bookings
create or replace function public.enforce_pay_before_release()
returns trigger
language plpgsql
as $
declare
  v_outstanding bigint;
  v_override boolean;
begin
  select outstanding_balance_ngn, override_applied
  into v_outstanding, v_override
  from public.orders
  where id = new.order_id;

  if not found then
    raise exception 'Order % not found.', new.order_id;
  end if;

  if new.status not in ('LOCKED_UNPAID', 'CANCELLED') then
    if coalesce(v_outstanding, 1) > 0 and coalesce(v_override, false) = false then
      raise exception 'Pay-Before-Delivery policy violation: order % still has outstanding balance % NGN.', new.order_id, v_outstanding;
    end if;
  end if;

  return new;
end;
$;

drop trigger if exists trg_delivery_pay_before_release on public.delivery_records;
create trigger trg_delivery_pay_before_release
before insert or update on public.delivery_records
for each row execute function public.enforce_pay_before_release();

drop trigger if exists trg_installation_pay_before_release on public.installation_bookings;
create trigger trg_installation_pay_before_release
before insert or update on public.installation_bookings
for each row execute function public.enforce_pay_before_release();

-- Enforce max 4-month monthly instalments strictly on all new (non-legacy) orders and plans
create or replace function public.enforce_new_order_instalment_rules()
returns trigger
language plpgsql
as $
begin
  if coalesce(new.is_legacy_migrated, false) = false then
    if new.duration_months < 1 or new.duration_months > 4 then
      raise exception 'Instalment duration cannot exceed 4 months (received %).', new.duration_months;
    end if;
    if tg_table_name = 'orders' and new.payment_frequency not in ('full', 'monthly') then
      raise exception 'Unsupported payment frequency %. Only full or monthly plans up to 4 months are allowed.', new.payment_frequency;
    end if;
  end if;
  return new;
end;
$;

drop trigger if exists trg_orders_max_4_months on public.orders;
create trigger trg_orders_max_4_months
before insert or update on public.orders
for each row execute function public.enforce_new_order_instalment_rules();

drop trigger if exists trg_plans_max_4_months on public.instalment_plans;
create trigger trg_plans_max_4_months
before insert or update on public.instalment_plans
for each row execute function public.enforce_new_order_instalment_rules();

-- 16. NOTIFICATIONS
create table if not exists public.notifications (
  id text primary key default ('notif_' || replace(gen_random_uuid()::text, '-', '')),
  user_id uuid not null references public.profiles(id) on delete cascade,
  recipient_email text not null default '',
  recipient_phone text not null default '',
  type text not null,
  title text not null,
  message text not null,
  channel text not null default 'in_app' check (channel in ('in_app', 'email', 'whatsapp')),
  status text not null default 'LOGGED' check (status in ('SENT', 'QUEUED', 'LOGGED')),
  order_id text references public.orders(id) on delete set null,
  is_read boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_created on public.notifications (user_id, created_at desc);

-- ============================================================================
-- Supporting OFFNOT Storefront Tables (preserving all existing features)
-- ============================================================================

create table if not exists public.store_settings (
  id text primary key default 'storeConfig',
  allowed_durations integer[] not null default array[1,2,3,4]::integer[],
  default_initial_deposit_percent numeric(5,2) not null default 40,
  default_admin_charge_percent numeric(5,2) not null default 0,
  monthly_markup_percent numeric(6,2) not null default 3.0,
  min_product_instalment_ngn bigint not null default 100000,
  grace_period_days integer not null default 5,
  auto_payment_reminders boolean not null default true,
  reminder_days_before_due integer not null default 3,
  payment_reminder_template text not null default '',
  bank_name text not null default 'GTBank',
  bank_account_name text not null default 'OFFNOT ENERGY NIGERIA',
  bank_account_number text not null default '',
  support_phone text not null default '07047053453',
  support_whatsapp text not null default '2347047053453',
  support_email text not null default 'offnotenergy@gmail.com',
  company_tagline text not null default 'CLEAN ENERGY, STRONGER TOMORROW',
  social_links jsonb not null default '[]'::jsonb,
  branches jsonb not null default '[]'::jsonb,
  instalment_terms text not null default '',
  warranty_policy text not null default '',
  return_policy text not null default '',
  privacy_policy text not null default '',
  terms_and_conditions text not null default '',
  auto_happy_new_month boolean not null default true,
  happy_new_month_message text not null default '',
  last_new_month_sent text not null default '',
  logo_url text not null default '/assets/offnot-logo.jpg',
  favicon_url text not null default '/assets/offnot-logo.jpg',
  app_icon_url text not null default '/pwa-512x512.png',
  hero_config jsonb not null default '{}'::jsonb,
  auto_whatsapp_welcome boolean not null default true,
  whatsapp_provider text not null default 'meta_cloud',
  whatsapp_phone_number_id text not null default '',
  whatsapp_sender_id text not null default 'OFFNOT ENERGY',
  whatsapp_welcome_template text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.banners (
  id text primary key,
  title text not null,
  subtitle text not null default '',
  cta_text text not null default 'Explore',
  cta_route text not null default 'packages',
  image_url text not null default '',
  theme_variant text not null default 'emerald',
  display_mode text not null default 'text_banner',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.featured_sections (
  id text primary key,
  key text not null unique,
  label text not null,
  image_url text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.flash_sales (
  id text primary key,
  title text not null,
  badge_text text not null default 'FLASH SLASH SALE',
  description text not null default '',
  target_type text not null check (target_type in ('package', 'product')),
  target_id text not null,
  target_name text not null,
  target_image_url text not null default '',
  original_price_ngn bigint not null check (original_price_ngn >= 0),
  flash_price_ngn bigint not null check (flash_price_ngn >= 0),
  max_buyers integer not null check (max_buyers between 1 and 100),
  claimed_count integer not null default 0 check (claimed_count >= 0 and claimed_count <= max_buyers),
  claimed_user_ids uuid[] not null default array[]::uuid[],
  is_active boolean not null default true,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'PAUSED', 'SOLD_OUT')),
  ends_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.reviews (
  id text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  customer_name text not null,
  location text not null,
  package_or_product text not null,
  rating integer not null check (rating between 1 and 5),
  quote text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.inquiries (
  id text primary key default ('inq_' || replace(gen_random_uuid()::text, '-', '')),
  name text not null,
  email text not null,
  phone text not null,
  branch text not null default '',
  service_type text not null default '',
  message text not null,
  status text not null default 'NEW' check (status in ('NEW', 'IN_PROGRESS', 'RESOLVED')),
  created_at timestamptz not null default now()
);

create table if not exists public.refund_requests (
  id text primary key default ('ref_' || replace(gen_random_uuid()::text, '-', '')),
  order_id text not null references public.orders(id) on delete restrict,
  order_number text not null,
  user_id uuid not null references public.profiles(id) on delete restrict,
  customer_name text not null,
  customer_email text not null,
  customer_phone text not null default '',
  amount_requested_ngn bigint not null check (amount_requested_ngn > 0),
  reason text not null,
  bank_name text not null,
  account_number text not null,
  account_name text not null,
  status text not null default 'REQUESTED' check (status in ('REQUESTED', 'APPROVED', 'REFUNDED', 'DECLINED')),
  admin_notes text not null default '',
  refund_reference text not null default '',
  processed_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id text primary key default ('aud_' || replace(gen_random_uuid()::text, '-', '')),
  action text not null,
  actor_uid text not null,
  actor_email text not null,
  actor_role text not null,
  target_type text not null,
  target_id text not null,
  details text not null,
  reason text not null default '',
  created_at timestamptz not null default now()
);

-- Storage buckets for product/package/brand media and bank transfer proofs
insert into storage.buckets (id, name, public)
values
  ('product-images', 'product-images', true),
  ('package-images', 'package-images', true),
  ('brand-assets', 'brand-assets', true),
  ('payment-proofs', 'payment-proofs', false)
on conflict (id) do nothing;

-- ============================================================================
-- OFFNOT ENERGY — Supabase Row Level Security (RLS) Policies (Part 2)
-- Secures customer, accounts, sales, manager, and super_admin access
-- ============================================================================

-- Security Helper Functions (SECURITY DEFINER avoids infinite recursion in RLS)
create or replace function public.current_profile_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $
  select id from public.profiles where auth_user_id = auth.uid() limit 1;
$;

create or replace function public.current_admin_role()
returns text
language sql
stable
security definer
set search_path = public
as $
  select a.role
  from public.admin_users a
  join public.profiles p on p.id = a.profile_id
  where p.auth_user_id = auth.uid()
    and a.active = true
    and p.disabled = false
  limit 1;
$;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select public.current_admin_role() is not null;
$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select public.current_admin_role() = 'super_admin'
      or (lower(coalesce(auth.jwt() ->> 'email', '')) = 'francisgabriel932@gmail.com'
          and coalesce((auth.jwt() ->> 'email_verified')::boolean, false) = true);
$;

create or replace function public.is_manager_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select public.is_super_admin()
      or public.current_admin_role() in ('ceo', 'managing_director', 'manager');
$;

create or replace function public.is_accounts_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select public.is_manager_or_above()
      or public.current_admin_role() = 'accounts_staff';
$;

create or replace function public.is_sales_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $
  select public.is_manager_or_above()
      or public.current_admin_role() in ('sales_rep', 'sales_staff');
$;

-- Enable RLS across ALL tables
alter table public.profiles enable row level security;
alter table public.saved_addresses enable row level security;
alter table public.admin_users enable row level security;
alter table public.role_permissions enable row level security;
alter table public.customers enable row level security;
alter table public.product_categories enable row level security;
alter table public.products enable row level security;
alter table public.inventory enable row level security;
alter table public.solar_packages enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.instalment_plans enable row level security;
alter table public.instalment_payments enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.paystack_webhook_events enable row level security;
alter table public.delivery_records enable row level security;
alter table public.installation_bookings enable row level security;
alter table public.notifications enable row level security;
alter table public.store_settings enable row level security;
alter table public.banners enable row level security;
alter table public.featured_sections enable row level security;
alter table public.flash_sales enable row level security;
alter table public.reviews enable row level security;
alter table public.inquiries enable row level security;
alter table public.refund_requests enable row level security;
alter table public.audit_logs enable row level security;

-- 1. PROFILES
drop policy if exists "profiles_select_own_or_staff" on public.profiles;
create policy "profiles_select_own_or_staff" on public.profiles
for select to authenticated
using (auth_user_id = auth.uid() or public.is_active_staff());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
for insert to authenticated
with check (auth_user_id = auth.uid() and disabled = false);

drop policy if exists "profiles_update_own_or_super_admin" on public.profiles;
create policy "profiles_update_own_or_super_admin" on public.profiles
for update to authenticated
using (auth_user_id = auth.uid() or public.is_super_admin())
with check (auth_user_id = auth.uid() or public.is_super_admin());

-- Prevent customers from self-unsuspending
create or replace function public.guard_profile_sensitive_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $
begin
  if auth.role() = 'service_role' then
    return new;
  end if;
  if not public.is_super_admin() then
    new.disabled := old.disabled;
    new.suspended_at := old.suspended_at;
    new.suspended_reason := old.suspended_reason;
    new.firebase_uid := old.firebase_uid;
  end if;
  return new;
end;
$;

drop trigger if exists trg_guard_profile_columns on public.profiles;
create trigger trg_guard_profile_columns
before update on public.profiles
for each row execute function public.guard_profile_sensitive_columns();

-- 2. SAVED ADDRESSES
drop policy if exists "addresses_owner_or_staff_select" on public.saved_addresses;
create policy "addresses_owner_or_staff_select" on public.saved_addresses
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "addresses_owner_insert" on public.saved_addresses;
create policy "addresses_owner_insert" on public.saved_addresses
for insert to authenticated
with check (user_id = public.current_profile_id());

drop policy if exists "addresses_owner_update" on public.saved_addresses;
create policy "addresses_owner_update" on public.saved_addresses
for update to authenticated
using (user_id = public.current_profile_id())
with check (user_id = public.current_profile_id());

drop policy if exists "addresses_owner_delete" on public.saved_addresses;
create policy "addresses_owner_delete" on public.saved_addresses
for delete to authenticated
using (user_id = public.current_profile_id() or public.is_super_admin());

-- 3. ADMIN USERS & ROLE PERMISSIONS
drop policy if exists "admin_users_staff_select" on public.admin_users;
create policy "admin_users_staff_select" on public.admin_users
for select to authenticated
using (profile_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "admin_users_super_admin_all" on public.admin_users;
create policy "admin_users_super_admin_all" on public.admin_users
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

drop policy if exists "role_permissions_staff_select" on public.role_permissions;
create policy "role_permissions_staff_select" on public.role_permissions
for select to authenticated
using (public.is_active_staff());

drop policy if exists "role_permissions_super_admin_write" on public.role_permissions;
create policy "role_permissions_super_admin_write" on public.role_permissions
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

-- 4. CUSTOMERS
drop policy if exists "customers_owner_or_staff_select" on public.customers;
create policy "customers_owner_or_staff_select" on public.customers
for select to authenticated
using (profile_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "customers_owner_insert" on public.customers;
create policy "customers_owner_insert" on public.customers
for insert to authenticated
with check (profile_id = public.current_profile_id());

drop policy if exists "customers_owner_or_staff_update" on public.customers;
create policy "customers_owner_or_staff_update" on public.customers
for update to authenticated
using (profile_id = public.current_profile_id() or public.is_manager_or_above())
with check (profile_id = public.current_profile_id() or public.is_manager_or_above());

-- 5. PRODUCT CATEGORIES & PRODUCTS
drop policy if exists "categories_public_read" on public.product_categories;
create policy "categories_public_read" on public.product_categories
for select to anon, authenticated
using (is_active = true or public.is_active_staff());

drop policy if exists "categories_admin_write" on public.product_categories;
create policy "categories_admin_write" on public.product_categories
for all to authenticated
using (public.is_manager_or_above())
with check (public.is_manager_or_above());

drop policy if exists "products_public_read" on public.products;
create policy "products_public_read" on public.products
for select to anon, authenticated
using (is_published = true or public.is_active_staff());

drop policy if exists "products_sales_write" on public.products;
create policy "products_sales_write" on public.products
for insert to authenticated
with check (public.is_sales_or_above());

drop policy if exists "products_sales_update" on public.products;
create policy "products_sales_update" on public.products
for update to authenticated
using (public.is_sales_or_above())
with check (public.is_sales_or_above());

drop policy if exists "products_manager_delete" on public.products;
create policy "products_manager_delete" on public.products
for delete to authenticated
using (public.is_manager_or_above());

-- 6. INVENTORY (Public read availability; only sales/manager/service_role update)
drop policy if exists "inventory_public_read" on public.inventory;
create policy "inventory_public_read" on public.inventory
for select to anon, authenticated
using (true);

drop policy if exists "inventory_sales_write" on public.inventory;
create policy "inventory_sales_write" on public.inventory
for all to authenticated
using (public.is_sales_or_above())
with check (public.is_sales_or_above());

-- 7. SOLAR PACKAGES
drop policy if exists "packages_public_or_assigned_read" on public.solar_packages;
create policy "packages_public_or_assigned_read" on public.solar_packages
for select to anon, authenticated
using (
  is_published = true
  or public.is_active_staff()
  or (auth.uid() is not null and assigned_user_id = public.current_profile_id())
);

drop policy if exists "packages_manager_write" on public.solar_packages;
create policy "packages_manager_write" on public.solar_packages
for insert to authenticated
with check (public.is_manager_or_above());

drop policy if exists "packages_manager_update" on public.solar_packages;
create policy "packages_manager_update" on public.solar_packages
for update to authenticated
using (public.is_manager_or_above())
with check (public.is_manager_or_above());

drop policy if exists "packages_super_admin_delete" on public.solar_packages;
create policy "packages_super_admin_delete" on public.solar_packages
for delete to authenticated
using (public.is_super_admin());

-- 8. ORDERS (Customers read/create unpaid orders; CANNOT self-mark paid or authorize delivery)
drop policy if exists "orders_owner_or_staff_select" on public.orders;
create policy "orders_owner_or_staff_select" on public.orders
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "orders_customer_create_unpaid" on public.orders;
create policy "orders_customer_create_unpaid" on public.orders
for insert to authenticated
with check (
  user_id = public.current_profile_id()
  and amount_paid_ngn = 0
  and outstanding_balance_ngn = total_amount_ngn
  and payment_status = 'UNPAID'
  and delivery_authorized = false
  and override_applied = false
  and duration_months between 1 and 4
);

drop policy if exists "orders_staff_or_safe_customer_update" on public.orders;
create policy "orders_staff_or_safe_customer_update" on public.orders
for update to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff())
with check (user_id = public.current_profile_id() or public.is_active_staff());

create or replace function public.guard_order_financial_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $
begin
  if auth.role() = 'service_role' then
    return new;
  end if;

  if not public.is_active_staff() then
    -- Customers CANNOT alter paid balances, totals, or delivery authorization directly!
    if new.amount_paid_ngn <> old.amount_paid_ngn
       or new.total_amount_ngn <> old.total_amount_ngn
       or new.outstanding_balance_ngn <> old.outstanding_balance_ngn
       or new.delivery_authorized <> old.delivery_authorized
       or new.override_applied <> old.override_applied then
      raise exception 'Order financial amounts and delivery release must be verified server-side.';
    end if;

    -- Customers cannot cancel once payment has started
    if new.order_status = 'CANCELLED' and (old.amount_paid_ngn > 0 or old.payment_status <> 'UNPAID') then
      raise exception 'Paid or pending verification orders cannot be cancelled by customer.';
    end if;
  end if;

  return new;
end;
$;

drop trigger if exists trg_guard_order_integrity on public.orders;
create trigger trg_guard_order_integrity
before update on public.orders
for each row execute function public.guard_order_financial_integrity();

-- 9. ORDER ITEMS
drop policy if exists "order_items_owner_or_staff_select" on public.order_items;
create policy "order_items_owner_or_staff_select" on public.order_items
for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_id
      and (o.user_id = public.current_profile_id() or public.is_active_staff())
  )
);

drop policy if exists "order_items_owner_insert" on public.order_items;
create policy "order_items_owner_insert" on public.order_items
for insert to authenticated
with check (
  exists (
    select 1 from public.orders o
    where o.id = order_id
      and o.user_id = public.current_profile_id()
      and o.amount_paid_ngn = 0
  )
);

-- 10. INSTALMENT PLANS & INSTALMENT PAYMENTS
drop policy if exists "instalment_plans_select" on public.instalment_plans;
create policy "instalment_plans_select" on public.instalment_plans
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "instalment_plans_owner_insert" on public.instalment_plans;
create policy "instalment_plans_owner_insert" on public.instalment_plans
for insert to authenticated
with check (user_id = public.current_profile_id() and amount_paid_ngn = 0 and duration_months between 1 and 4);

drop policy if exists "instalment_payments_select" on public.instalment_payments;
create policy "instalment_payments_select" on public.instalment_payments
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "instalment_payments_owner_insert" on public.instalment_payments;
create policy "instalment_payments_owner_insert" on public.instalment_payments
for insert to authenticated
with check (user_id = public.current_profile_id() and amount_paid_ngn = 0 and status = 'PENDING');

-- 11. PAYMENT TRANSACTIONS (Customers CANNOT create VERIFIED Paystack rows directly!)
drop policy if exists "payment_tx_select" on public.payment_transactions;
create policy "payment_tx_select" on public.payment_transactions
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "payment_tx_customer_bank_transfer_insert" on public.payment_transactions;
create policy "payment_tx_customer_bank_transfer_insert" on public.payment_transactions
for insert to authenticated
with check (
  (user_id = public.current_profile_id()
   and method = 'bank_transfer'
   and status = 'PENDING_VERIFICATION')
  or public.is_accounts_or_above()
);

drop policy if exists "payment_tx_accounts_update" on public.payment_transactions;
create policy "payment_tx_accounts_update" on public.payment_transactions
for update to authenticated
using (public.is_accounts_or_above())
with check (public.is_accounts_or_above());

-- 12. DELIVERY RECORDS & INSTALLATION BOOKINGS
drop policy if exists "delivery_records_select" on public.delivery_records;
create policy "delivery_records_select" on public.delivery_records
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "delivery_records_owner_insert_locked" on public.delivery_records;
create policy "delivery_records_owner_insert_locked" on public.delivery_records
for insert to authenticated
with check (user_id = public.current_profile_id() and status = 'LOCKED_UNPAID');

drop policy if exists "delivery_records_sales_update" on public.delivery_records;
create policy "delivery_records_sales_update" on public.delivery_records
for update to authenticated
using (public.is_sales_or_above())
with check (public.is_sales_or_above());

drop policy if exists "installation_bookings_select" on public.installation_bookings;
create policy "installation_bookings_select" on public.installation_bookings
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "installation_bookings_owner_insert_locked" on public.installation_bookings;
create policy "installation_bookings_owner_insert_locked" on public.installation_bookings
for insert to authenticated
with check (user_id = public.current_profile_id() and status = 'LOCKED_UNPAID');

drop policy if exists "installation_bookings_sales_update" on public.installation_bookings;
create policy "installation_bookings_sales_update" on public.installation_bookings
for update to authenticated
using (public.is_sales_or_above())
with check (public.is_sales_or_above());

-- 13. NOTIFICATIONS, SETTINGS, BANNERS, FEATURED, FLASH SALES, REVIEWS, INQUIRIES, REFUNDS, AUDIT LOGS
drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "notifications_insert" on public.notifications;
create policy "notifications_insert" on public.notifications
for insert to authenticated
with check (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "notifications_update_read" on public.notifications;
create policy "notifications_update_read" on public.notifications
for update to authenticated
using (user_id = public.current_profile_id() or public.is_super_admin())
with check (user_id = public.current_profile_id() or public.is_super_admin());

drop policy if exists "store_settings_public_read" on public.store_settings;
create policy "store_settings_public_read" on public.store_settings
for select to anon, authenticated
using (true);

drop policy if exists "store_settings_admin_write" on public.store_settings;
create policy "store_settings_admin_write" on public.store_settings
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

drop policy if exists "banners_public_read" on public.banners;
create policy "banners_public_read" on public.banners
for select to anon, authenticated
using (is_active = true or public.is_super_admin());

drop policy if exists "banners_super_admin_write" on public.banners;
create policy "banners_super_admin_write" on public.banners
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

drop policy if exists "featured_sections_public_read" on public.featured_sections;
create policy "featured_sections_public_read" on public.featured_sections
for select to anon, authenticated
using (true);

drop policy if exists "featured_sections_super_admin_write" on public.featured_sections;
create policy "featured_sections_super_admin_write" on public.featured_sections
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

drop policy if exists "flash_sales_public_read" on public.flash_sales;
create policy "flash_sales_public_read" on public.flash_sales
for select to anon, authenticated
using (is_active = true or public.is_super_admin());

drop policy if exists "flash_sales_super_admin_write" on public.flash_sales;
create policy "flash_sales_super_admin_write" on public.flash_sales
for all to authenticated
using (public.is_super_admin())
with check (public.is_super_admin());

drop policy if exists "reviews_public_read" on public.reviews;
create policy "reviews_public_read" on public.reviews
for select to anon, authenticated
using (is_published = true or user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "reviews_customer_create" on public.reviews;
create policy "reviews_customer_create" on public.reviews
for insert to authenticated
with check (user_id = public.current_profile_id() and is_published = false);

drop policy if exists "reviews_manager_moderate" on public.reviews;
create policy "reviews_manager_moderate" on public.reviews
for update to authenticated
using (public.is_manager_or_above())
with check (public.is_manager_or_above());

drop policy if exists "inquiries_public_insert" on public.inquiries;
create policy "inquiries_public_insert" on public.inquiries
for insert to anon, authenticated
with check (status = 'NEW');

drop policy if exists "inquiries_staff_select_update" on public.inquiries;
create policy "inquiries_staff_select_update" on public.inquiries
for select to authenticated
using (public.is_active_staff());

drop policy if exists "inquiries_sales_update" on public.inquiries;
create policy "inquiries_sales_update" on public.inquiries
for update to authenticated
using (public.is_sales_or_above())
with check (public.is_sales_or_above());

drop policy if exists "refunds_select" on public.refund_requests;
create policy "refunds_select" on public.refund_requests
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "refunds_customer_create" on public.refund_requests;
create policy "refunds_customer_create" on public.refund_requests
for insert to authenticated
with check (user_id = public.current_profile_id() and status = 'REQUESTED');

drop policy if exists "refunds_accounts_update" on public.refund_requests;
create policy "refunds_accounts_update" on public.refund_requests
for update to authenticated
using (public.is_accounts_or_above())
with check (public.is_accounts_or_above());

drop policy if exists "audit_logs_staff_select" on public.audit_logs;
create policy "audit_logs_staff_select" on public.audit_logs
for select to authenticated
using (public.is_active_staff());

drop policy if exists "audit_logs_staff_insert" on public.audit_logs;
create policy "audit_logs_staff_insert" on public.audit_logs
for insert to authenticated
with check (public.is_active_staff());

-- Storage Policies (Public read for catalog/brand assets, Staff write; Authenticated own/staff for payment proofs)
drop policy if exists "storage_public_catalog_read" on storage.objects;
create policy "storage_public_catalog_read" on storage.objects
for select to anon, authenticated
using (bucket_id in ('product-images', 'package-images', 'brand-assets'));

drop policy if exists "storage_staff_catalog_write" on storage.objects;
create policy "storage_staff_catalog_write" on storage.objects
for insert to authenticated
with check (bucket_id in ('product-images', 'package-images', 'brand-assets') and public.is_sales_or_above());

drop policy if exists "storage_staff_catalog_update" on storage.objects;
create policy "storage_staff_catalog_update" on storage.objects
for update to authenticated
using (bucket_id in ('product-images', 'package-images', 'brand-assets') and public.is_sales_or_above());

drop policy if exists "storage_staff_catalog_delete" on storage.objects;
create policy "storage_staff_catalog_delete" on storage.objects
for delete to authenticated
using (bucket_id in ('product-images', 'package-images', 'brand-assets') and public.is_manager_or_above());

drop policy if exists "storage_proofs_owner_or_accounts" on storage.objects;
create policy "storage_proofs_owner_or_accounts" on storage.objects
for select to authenticated
using (
  bucket_id = 'payment-proofs'
  and ((storage.foldername(name))[1] = auth.uid()::text or public.is_accounts_or_above())
);

drop policy if exists "storage_proofs_owner_insert" on storage.objects;
create policy "storage_proofs_owner_insert" on storage.objects
for insert to authenticated
with check (
  bucket_id = 'payment-proofs'
  and (storage.foldername(name))[1] = auth.uid()::text
);

-- ============================================================================
-- OFFNOT ENERGY — Atomic Payment Processing, Auth Sync & Seed Data (Part 3)
-- ============================================================================

-- 1. Automatic Profile/Admin/Customer Linking on Supabase Auth Signup/Sign-In
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public
as $
declare
  v_profile_id uuid;
  v_email text;
  v_name text;
  v_phone text;
  v_account_type text;
begin
  v_email := lower(coalesce(new.email, new.id::text || '@users.offnot.local'));
  v_name := left(coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    split_part(v_email, '@', 1),
    'OFFNOT Customer'
  ), 120);
  v_phone := left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 32);
  v_account_type := case
    when (new.raw_user_meta_data ->> 'account_type') = 'installer' then 'installer'
    else 'end_user'
  end;

  -- Reconcile existing migrated profile by email if present
  select id into v_profile_id
  from public.profiles
  where lower(email) = v_email
  limit 1;

  if v_profile_id is not null then
    update public.profiles
    set auth_user_id = new.id,
        display_name = case when display_name = '' then v_name else display_name end,
        updated_at = now()
    where id = v_profile_id;
  else
    insert into public.profiles (auth_user_id, display_name, email, phone, account_type)
    values (new.id, v_name, v_email, v_phone, v_account_type)
    returning id into v_profile_id;
  end if;

  -- Ensure customer record exists
  insert into public.customers (profile_id, full_name, email, phone, account_type)
  values (v_profile_id, v_name, v_email, v_phone, v_account_type)
  on conflict (profile_id) do update
    set email = excluded.email,
        updated_at = now();

  -- Link migrated admin_users row by email, or bootstrap super_admin for verified owner email
  update public.admin_users
  set profile_id = v_profile_id,
      updated_at = now()
  where lower(email) = v_email
    and (profile_id is null or profile_id = v_profile_id);

  if v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null then
    insert into public.admin_users (profile_id, email, display_name, role, branch, active)
    values (v_profile_id, v_email, v_name, 'super_admin', 'Head Office', true)
    on conflict (profile_id) do update
      set role = 'super_admin',
          active = true,
          updated_at = now();
  end if;

  return new;
end;
$;

drop trigger if exists trg_on_auth_user_created on auth.users;
create trigger trg_on_auth_user_created
after insert or update of email_confirmed_at on auth.users
for each row execute function public.handle_auth_user_upsert();

-- 2. Atomic Inventory Reservation & Release
create or replace function public.reserve_product_inventory(
  p_product_id text,
  p_quantity integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $
declare
  v_stock integer;
begin
  if p_quantity <= 0 then
    return false;
  end if;

  select stock_quantity into v_stock
  from public.inventory
  where product_id = p_product_id
  for update;

  if not found or v_stock < p_quantity then
    return false;
  end if;

  update public.inventory
  set stock_quantity = stock_quantity - p_quantity,
      reserved_quantity = reserved_quantity + p_quantity,
      updated_at = now()
  where product_id = p_product_id;

  return true;
end;
$;

-- 3. Idempotent Server-Verified Paystack Payment Processor (Called strictly via service_role Edge Functions)
create or replace function public.process_verified_paystack_payment(
  p_reference text,
  p_paystack_tx_id text,
  p_order_id text,
  p_amount_kobo bigint,
  p_channel text,
  p_gateway_payload jsonb,
  p_instalment_number integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $
declare
  v_existing_status text;
  v_existing_receipt text;
  v_order public.orders%rowtype;
  v_amount_ngn bigint;
  v_new_paid bigint;
  v_new_outstanding bigint;
  v_fully_paid boolean;
  v_receipt text;
  v_remaining_covered bigint;
  v_inst record;
  v_next_due date;
begin
  if p_amount_kobo <= 0 then
    raise exception 'Verified amount must be positive.';
  end if;
  v_amount_ngn := round(p_amount_kobo / 100.0);

  -- Lock any existing transaction row by reference for strict idempotency
  select status, receipt_number
  into v_existing_status, v_existing_receipt
  from public.payment_transactions
  where reference = p_reference
  for update;

  if v_existing_status = 'VERIFIED' then
    return jsonb_build_object(
      'idempotent', true,
      'receiptNumber', v_existing_receipt,
      'orderId', p_order_id
    );
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order % not found.', p_order_id;
  end if;

  v_receipt := coalesce(v_existing_receipt, 'RCP-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(p_reference), 1, 6)));

  insert into public.payment_transactions (
    receipt_number, reference, paystack_transaction_id, order_id, order_number, user_id,
    customer_name, customer_email, amount_ngn, amount_kobo, currency, method, channel,
    gateway_status, status, instalment_number, verified_by, verified_at, raw_gateway_payload, notes
  )
  values (
    v_receipt, p_reference, p_paystack_tx_id, v_order.id, v_order.order_number, v_order.user_id,
    v_order.customer_name, v_order.customer_email, v_amount_ngn, p_amount_kobo, 'NGN', 'paystack',
    coalesce(nullif(p_channel, ''), 'paystack'), 'success', 'VERIFIED',
    greatest(1, least(4, coalesce(p_instalment_number, 1))),
    'Paystack Server Verification', now(), p_gateway_payload, 'Server-verified Paystack payment'
  )
  on conflict (reference) do update
    set paystack_transaction_id = excluded.paystack_transaction_id,
        channel = excluded.channel,
        gateway_status = 'success',
        status = 'VERIFIED',
        verified_by = 'Paystack Server Verification',
        verified_at = now(),
        raw_gateway_payload = excluded.raw_gateway_payload,
        updated_at = now();

  v_new_paid := least(v_order.total_amount_ngn, v_order.amount_paid_ngn + v_amount_ngn);
  v_new_outstanding := greatest(0, v_order.total_amount_ngn - v_new_paid);
  v_fully_paid := (v_new_outstanding = 0);

  update public.orders
  set amount_paid_ngn = v_new_paid,
      outstanding_balance_ngn = v_new_outstanding,
      payment_status = case when v_fully_paid then 'FULLY_PAID' else 'PARTIALLY_PAID' end,
      order_status = case
        when v_fully_paid and order_status not in ('SCHEDULED_FOR_INSTALLATION', 'COMPLETED') then 'FULLY_PAID_AWAITING_DELIVERY'
        when not v_fully_paid then 'IN_INSTALMENT'
        else order_status
      end,
      delivery_authorized = case when v_fully_paid then true else delivery_authorized end,
      updated_at = now()
  where id = v_order.id;

  -- Cascade payments cleanly across instalment_payments milestones
  v_remaining_covered := v_new_paid;
  for v_inst in
    select * from public.instalment_payments
    where order_id = v_order.id
    order by instalment_number asc
    for update
  loop
    if v_remaining_covered >= v_inst.amount_due_ngn and v_inst.amount_due_ngn > 0 then
      v_remaining_covered := v_remaining_covered - v_inst.amount_due_ngn;
      update public.instalment_payments
      set amount_paid_ngn = v_inst.amount_due_ngn,
          status = 'PAID',
          paid_at = coalesce(paid_at, now()),
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
    elsif v_remaining_covered > 0 then
      update public.instalment_payments
      set amount_paid_ngn = v_remaining_covered,
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
      v_remaining_covered := 0;
    end if;
  end loop;

  select min(due_date) into v_next_due
  from public.instalment_payments
  where order_id = v_order.id and status <> 'PAID';

  update public.instalment_plans
  set amount_paid_ngn = v_new_paid,
      remaining_balance_ngn = v_new_outstanding,
      status = case when v_fully_paid then 'COMPLETED' else 'ACTIVE' end,
      next_due_date = case when v_fully_paid then null else v_next_due end
  where order_id = v_order.id;

  -- Unlock delivery & installation ONLY when 100% paid
  if v_fully_paid then
    update public.delivery_records
    set status = case when status = 'LOCKED_UNPAID' then 'READY_FOR_DISPATCH' else status end
    where order_id = v_order.id;

    update public.installation_bookings
    set status = case when status = 'LOCKED_UNPAID' then 'SCHEDULED' else status end
    where order_id = v_order.id;
  end if;

  -- Claim limited flash sale slot atomically if applicable
  if v_order.flash_sale_id is not null and v_order.flash_sale_id <> '' then
    update public.flash_sales
    set claimed_user_ids = case
          when v_order.user_id = any(claimed_user_ids) then claimed_user_ids
          else array_append(claimed_user_ids, v_order.user_id)
        end,
        claimed_count = case
          when v_order.user_id = any(claimed_user_ids) then claimed_count
          else least(max_buyers, claimed_count + 1)
        end,
        status = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then 'SOLD_OUT'
          else status
        end,
        is_active = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then false
          else is_active
        end
    where id = v_order.flash_sale_id
      and is_active = true
      and status = 'ACTIVE';
  end if;

  -- Update customer cumulative spend metrics
  update public.customers
  set total_spent_ngn = total_spent_ngn + v_amount_ngn
  where profile_id = v_order.user_id;

  -- Insert in-app payment confirmation notification
  insert into public.notifications (
    user_id, recipient_email, recipient_phone, type, title, message, channel, status, order_id
  )
  values (
    v_order.user_id,
    v_order.customer_email,
    v_order.customer_phone,
    case when v_fully_paid then 'FULL_PAYMENT_COMPLETED' else 'PAYMENT_VERIFIED' end,
    'Payment Confirmed (' || v_receipt || ')',
    case
      when v_fully_paid then 'Your Paystack payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Order ' || v_order.order_number || ' is now FULLY PAID – READY FOR DELIVERY.'
      else 'Your Paystack instalment payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Remaining balance: ₦' || trim(to_char(v_new_outstanding, 'FM999,999,999,990')) || '.'
    end,
    'in_app',
    'LOGGED',
    v_order.id
  );

  return jsonb_build_object(
    'idempotent', false,
    'receiptNumber', v_receipt,
    'orderId', v_order.id,
    'amountPaidNgn', v_new_paid,
    'outstandingBalanceNgn', v_new_outstanding,
    'fullyPaid', v_fully_paid
  );
end;
$;

-- Seed 9 Product Categories
insert into public.product_categories (id, name, slug, sort_order, is_active) values
  ('cat-hybrid-inverters', 'Hybrid Inverters', 'hybrid-inverters', 1, true),
  ('cat-lithium-batteries', 'Lithium Batteries', 'lithium-batteries', 2, true),
  ('cat-tubular-batteries', 'Tubular Batteries', 'tubular-batteries', 3, true),
  ('cat-solar-panels', 'Solar Panels', 'solar-panels', 4, true),
  ('cat-solar-generators', 'Solar Generators', 'solar-generators', 5, true),
  ('cat-portable-power-stations', 'Portable Power Stations', 'portable-power-stations', 6, true),
  ('cat-solar-cables', 'Solar Cables', 'solar-cables', 7, true),
  ('cat-surge-protection-devices', 'Surge Protection Devices', 'surge-protection-devices', 8, true),
  ('cat-solar-accessories', 'Solar Accessories', 'solar-accessories', 9, true)
on conflict (id) do nothing;

-- Seed Default Role Permissions
insert into public.role_permissions (
  role, can_manage_products, can_manage_packages, can_approve_instalments,
  can_verify_payments, can_schedule_delivery, can_override_delivery_lock,
  can_manage_staff, can_edit_settings
) values
  ('super_admin', true, true, true, true, true, true, true, true),
  ('ceo', true, true, true, true, true, false, false, true),
  ('managing_director', true, true, true, true, true, false, false, true),
  ('manager', true, true, true, true, true, false, false, true),
  ('sales_rep', true, false, false, false, true, false, false, false),
  ('sales_staff', true, false, false, false, true, false, false, false),
  ('accounts_staff', false, false, false, true, false, false, false, false)
on conflict (role) do nothing;

-- Seed Store Settings (max 4 months allowed durations)
insert into public.store_settings (id, allowed_durations, default_initial_deposit_percent, monthly_markup_percent, min_product_instalment_ngn)
values ('storeConfig', array[1,2,3,4]::integer[], 40, 3.0, 100000)
on conflict (id) do nothing;

BEGIN;

-- 1. STORE SETTINGS
INSERT INTO public.store_settings (
  id, allowed_durations, default_initial_deposit_percent, default_admin_charge_percent,
  monthly_markup_percent, min_product_instalment_ngn, grace_period_days,
  auto_payment_reminders, reminder_days_before_due, payment_reminder_template,
  bank_name, bank_account_name, bank_account_number,
  support_phone, support_whatsapp, support_email, company_tagline,
  social_links, branches, instalment_terms, warranty_policy, return_policy,
  privacy_policy, terms_and_conditions, auto_happy_new_month, happy_new_month_message,
  last_new_month_sent, logo_url, favicon_url, app_icon_url, hero_config,
  auto_whatsapp_welcome, whatsapp_provider, whatsapp_phone_number_id,
  whatsapp_sender_id, whatsapp_welcome_template
) VALUES (
  'storeConfig',
  array[1,2,3,4]::integer[],
  0,
  0,
  3,
  100000,
  5,
  true,
  3,
  '',
  'U.B.A',
  'OFFNOT ENERGY',
  '1029841450',
  '07047053453',
  '2347047053453',
  'offnotenergy@gmail.com',
  'CLEAN ENERGY, STRONGER TOMORROW',
  '[]'::jsonb,
  '[]'::jsonb,
  '1. Maximum Repayment Duration: OFFNOT ENERGY offers flexible instalment plans up to a maximum of five (5) months (Full Payment, 2, 3, 4, or 5 months).
2. Management Approval: All instalment applications are subject to review and approval by OFFNOT ENERGY management before payment collection begins.
3. Strict Pay-Before-Delivery Policy: Customers MUST complete 100% of all required instalment payments before any solar package or equipment is released, dispatched, or scheduled for installation. No delivery, dispatch, or installation occurs before full payment is verified.
4. Completion & Scheduling: Once your final instalment brings the outstanding balance to ₦0, your order status automatically updates to "FULLY PAID – AWAITING DELIVERY" and our engineering team schedules delivery and professional installation.
5. Payment Verification: Online payments via Paystack/Flutterwave are verified automatically on our server. Direct bank transfers are verified by OFFNOT ENERGY Accounts Staff before updating your balance.',
  'OFFNOT ENERGY supplies genuine solar components backed by manufacturer and branch warranty terms configured per product and solar package. Warranty documentation and official receipts are issued upon verified full payment and installation completion. Configure specific manufacturer warranty periods per product in the Admin Dashboard.',
  'Unused individual products in sealed original packaging may be inspected at our Dugbe or Dalute branch in Ibadan within the approved inspection window, subject to technical verification. Complete solar packages paid on instalment are reserved upon approval and released only after 100% payment completion.',
  'OFFNOT ENERGY respects customer privacy. Personal contact details, saved Nigerian delivery addresses, and payment transaction references are stored securely to process orders, verify instalment schedules, coordinate installation in Ibadan and nationwide, and dispatch official payment receipts.',
  'All purchases on the OFFNOT ENERGY platform are governed by Nigerian commercial regulations and our strict PAY FULLY BEFORE DELIVERY AND INSTALLATION policy for instalment solar packages. Prices are denominated in Nigerian Naira (₦).',
  true,
  '',
  '',
  '/assets/offnot-logo.jpg',
  '/assets/offnot-logo.jpg',
  '/pwa-512x512.png',
  '{}'::jsonb,
  true,
  'meta_cloud',
  '',
  'OFFNOT ENERGY',
  ''
)
ON CONFLICT (id) DO UPDATE SET
  allowed_durations = EXCLUDED.allowed_durations,
  default_initial_deposit_percent = EXCLUDED.default_initial_deposit_percent,
  default_admin_charge_percent = EXCLUDED.default_admin_charge_percent,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  min_product_instalment_ngn = EXCLUDED.min_product_instalment_ngn,
  grace_period_days = EXCLUDED.grace_period_days,
  auto_payment_reminders = EXCLUDED.auto_payment_reminders,
  reminder_days_before_due = EXCLUDED.reminder_days_before_due,
  payment_reminder_template = EXCLUDED.payment_reminder_template,
  bank_name = EXCLUDED.bank_name,
  bank_account_name = EXCLUDED.bank_account_name,
  bank_account_number = EXCLUDED.bank_account_number,
  support_phone = EXCLUDED.support_phone,
  support_whatsapp = EXCLUDED.support_whatsapp,
  support_email = EXCLUDED.support_email,
  company_tagline = EXCLUDED.company_tagline,
  social_links = EXCLUDED.social_links,
  branches = EXCLUDED.branches,
  instalment_terms = EXCLUDED.instalment_terms,
  warranty_policy = EXCLUDED.warranty_policy,
  return_policy = EXCLUDED.return_policy,
  privacy_policy = EXCLUDED.privacy_policy,
  terms_and_conditions = EXCLUDED.terms_and_conditions,
  auto_happy_new_month = EXCLUDED.auto_happy_new_month,
  happy_new_month_message = EXCLUDED.happy_new_month_message,
  last_new_month_sent = EXCLUDED.last_new_month_sent,
  logo_url = EXCLUDED.logo_url,
  favicon_url = EXCLUDED.favicon_url,
  app_icon_url = EXCLUDED.app_icon_url,
  hero_config = EXCLUDED.hero_config,
  auto_whatsapp_welcome = EXCLUDED.auto_whatsapp_welcome,
  whatsapp_provider = EXCLUDED.whatsapp_provider,
  whatsapp_phone_number_id = EXCLUDED.whatsapp_phone_number_id,
  whatsapp_sender_id = EXCLUDED.whatsapp_sender_id,
  whatsapp_welcome_template = EXCLUDED.whatsapp_welcome_template,
  updated_at = now();

-- 6. PRODUCT CATEGORIES, PRODUCTS & INVENTORY
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-hybrid-inverters', 'Hybrid Inverters', 'hybrid-inverters', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-tubular-batteries', 'Tubular Batteries', 'tubular-batteries', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-solar-panels', 'Solar Panels', 'solar-panels', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-solar-generators', 'Solar Generators', 'solar-generators', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-surge-protection-devices', 'Surge Protection Devices', 'surge-protection-devices', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-solar-accessories', 'Solar Accessories', 'solar-accessories', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-lithium-batteries', 'Lithium Batteries', 'lithium-batteries', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-solar-cables', 'Solar Cables', 'solar-cables', true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.product_categories (id, name, slug, is_active)
VALUES ('cat-portable-power-stations', 'Portable Power Stations', 'portable-power-stations', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-invertek-hybrid-3kva-24v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Invertek Hybrid Inverter 3kVA / 24V', 'INVTK-HYB-3K24V',
  'Versatile 3kVA 24V Invertek hybrid solar inverter built for 2-battery residential and office solar setups.', '3kVA / 24V · Hybrid Solar MPPT · Pure Sine Wave',
  332000, 289000, true,
  NULL,
  '18 Months Manufacturer Warranty', '/assets/products/invertek_wall_inverter.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-invertek-hybrid-3kva-24v', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-3kva-24v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 3kVA / 24V', 'ITEL-INV-3K24V',
  '3kVA 24V Itel hybrid inverter offering clean, stable power conversion for homes, clinics, and offices.', '3kVA / 24V · Pure Sine Wave · MPPT Solar Charging · Smart LCD',
  344000, 299000, true,
  NULL,
  '24 Months Manufacturer Warranty', '/assets/products/itel_hybrid_inverter.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-3kva-24v', 14, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-powerzen-tubular-battery', 'cat-tubular-batteries', 'Tubular Batteries',
  'Powerzen Tubular Battery', 'PWRZEN-TUB-220',
  'Rugged Powerzen tall tubular deep-cycle battery engineered for long backup hours and Nigerian tropical temperature resilience.', 'Deep-Cycle Tall Tubular Plate · 12V · Heavy-Duty Electrolyte Design',
  242000, 210000, true,
  NULL,
  '18 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-powerzen-tubular-battery', 20, 0, 4)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-panel-jinko-550w', 'cat-solar-panels', 'Solar Panels',
  'Jinko 550W Solar Panel', 'JINKO-550W',
  'Genuine Tier-1 Jinko Solar 550W monocrystalline module delivering superior low-light and high-temperature yield across Nigeria.', '550W Tier-1 Jinko PV · Mono PERC Half-Cell · Anodized Aluminum Frame',
  138000, 120000, true,
  NULL,
  '25 Years Linear Output Warranty', '/assets/products/monocrystalline_solar_panel.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-panel-jinko-550w', 50, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-powertank-500w', 'cat-solar-generators', 'Solar Generators',
  'Itel 500W PowerTank', 'ITEL-PT-500W',
  '500W Itel All-In-One solar generator PowerTank suitable for TVs, fans, laptops, lighting, and mobile electronics.', '500W Output · Integrated LiFePO4 Battery · Solar MPPT Charging',
  322000, 280000, true,
  NULL,
  '12 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-powertank-500w', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-breaker-box-2way', 'cat-surge-protection-devices', 'Surge Protection Devices',
  '2-Way Breaker Box', 'BOX-BRK-2WAY',
  'Compact 2-way DIN-rail distribution enclosure for housing single DC or AC circuit breakers safely.', '2-Way DIN Rail Enclosure · Protective Transparent Cover',
  2000, 1500, true,
  NULL,
  '12 Months', '/assets/products/breaker_distribution_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-breaker-box-2way', 60, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-4kva-24v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 4kVA / 24V', 'ITEL-INV-4K24V',
  'Heavy-duty 4kVA 24V Itel hybrid inverter built to power residential freezers, pumping machines, lighting, and entertainment systems.', '4kVA / 24V · High-Efficiency MPPT · Lithium & Tubular Compatible',
  436000, 379000, true,
  NULL,
  '24 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-4kva-24v', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-distilled-water', 'cat-solar-accessories', 'Solar Accessories',
  'OFFNOT Distilled Battery Water', 'OFFNOT-DIST-H2O',
  'Ultra-pure de-ionized distilled water formulated specifically for topping up wet-cell tubular inverter batteries safely.', 'Zero-Mineral De-Ionized Water · Extends Tubular Battery Life',
  4500, 3500, true,
  NULL,
  'Sealed Purity Guarantee', '/assets/products/distilled_battery_water.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-distilled-water', 60, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-ac-breaker', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'AC Circuit Breaker', 'PROT-ACB-DIN',
  'DIN-rail AC miniature circuit breaker protecting inverter AC input and output distribution lines.', 'AC MCB · Rapid Short-Circuit Trip · Standard DIN Rail',
  6200, 5000, true,
  NULL,
  '12 Months', '/assets/products/din_circuit_breaker.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-ac-breaker', 60, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-breaker-box-13way', 'cat-surge-protection-devices', 'Surge Protection Devices',
  '13-Way Breaker Box', 'BOX-BRK-13WAY',
  'Full-width 13-way solar distribution board housing complete AC/DC breakers, changeovers, and SPDs.', '13-Way DIN Rail Distribution Panel · Heavy-Duty Enclosure',
  6200, 5000, true,
  NULL,
  '12 Months', '/assets/products/breaker_distribution_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-breaker-box-13way', 30, 0, 6)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-1-5kva-12v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 1.5kVA / 12V', 'ITEL-INV-1.5K12V',
  'Reliable 1.5kVA 12V Itel hybrid inverter ideal for apartments, studios, lighting, fans, Wi-Fi routers, and TVs.', '1.5kVA / 12V · Pure Sine Wave · Built-In Solar Charge Controller',
  250000, 218000, true,
  NULL,
  '24 Months Manufacturer Warranty', '/assets/products/itel_hybrid_inverter.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-1-5kva-12v', 15, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-floodlight-200w', 'cat-solar-accessories', 'Solar Accessories',
  '200W Solar Flood Light', 'LGT-FLD-200W',
  'Bright 200W outdoor solar floodlight for residential compounds, car parks, gates, and security perimeter lighting.', '200W High-Lumen Array · Auto Dusk-to-Dawn · IP66 Outdoor Rated',
  35000, 30000, true,
  NULL,
  '12 Months', '/assets/products/solar_led_floodlight.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-floodlight-200w', 25, 0, 5)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-battery-rack', 'cat-solar-accessories', 'Solar Accessories',
  'Steel Battery Rack', 'ACC-BAT-RACK',
  'Powder-coated steel battery rack providing safe, ventilated elevated storage for tubular or lithium batteries.', 'Reinforced Steel Frame · Moisture & Corrosion Resistant',
  14500, 12000, true,
  NULL,
  '12 Months', '/assets/products/steel_battery_rack.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-battery-rack', 25, 0, 4)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-floodlight-100w', 'cat-solar-accessories', 'Solar Accessories',
  '100W Solar Flood Light', 'LGT-FLD-100W',
  'All-weather 100W solar floodlight with dusk-to-dawn sensor, remote control, and dedicated solar charging panel.', '100W LED Floodlight · IP66 Weatherproof · Remote + Solar Panel Included',
  28500, 24000, true,
  NULL,
  '12 Months', '/assets/products/solar_led_floodlight.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-floodlight-100w', 30, 0, 5)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-plug-15amps', 'cat-solar-accessories', 'Solar Accessories',
  '15 Amps Plug', 'ACC-PLUG-15A',
  'Heavy-duty 15A round-pin plug for inverter outputs, stabilizers, and dedicated power sockets.', '15A Round-Pin Plug · Solid Brass Terminals',
  1500, 1100, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/wall_socket_plug.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-plug-15amps', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-11kva-48v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 11kVA / 48V', 'ITEL-INV-11K48V',
  'Commercial-grade 11kVA 48V Itel hybrid inverter for multi-appliance estates, hotels, and clinics.', '11kVA / 48V · High-Power MPPT · Grid & Generator Sync',
  1055000, 917000, true,
  NULL,
  '24 Months Manufacturer Warranty', '/assets/products/hybrid_inverter_unit.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-11kva-48v', 6, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-panel-rails', 'cat-solar-accessories', 'Solar Accessories',
  'Solar Panel Mounting Rails', 'ACC-PV-RAILS',
  'Anodized aluminum solar panel mounting rail kit engineered for secure roof anchoring in high-wind zones.', 'Extruded Aluminum PV Rail · Rust-Proof Finish',
  14500, 12000, true,
  NULL,
  '5 Years', '/assets/products/solar_panel_rails.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-panel-rails', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-breaker-box-4way', 'cat-surge-protection-devices', 'Surge Protection Devices',
  '4-Way Breaker Box', 'BOX-BRK-4WAY',
  '4-way DIN-rail combiner/distribution enclosure suitable for PV breakers and surge arresters.', '4-Way DIN Rail Enclosure · Flame-Retardant Housing',
  3800, 3000, true,
  NULL,
  '12 Months', '/assets/products/breaker_distribution_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-breaker-box-4way', 50, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-solar-camera-multi', 'cat-solar-accessories', 'Solar Accessories',
  'Multi-Lens Solar CCTV Camera', 'CAM-SOL-MULTI',
  'Advanced multi-lens solar security camera offering multi-angle panoramic monitoring without external grid power.', 'Multi-Lens Panoramic Coverage · High-Capacity Solar Battery · Smart Alerts',
  82000, 70000, true,
  NULL,
  '12 Months', '/assets/products/solar_cctv_camera.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-solar-camera-multi', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-trunking-pipe-20-40', 'cat-solar-accessories', 'Solar Accessories',
  'Trunking Pipe 20/40', 'TRK-20-40',
  'Neat 20×40mm PVC electrical cable trunking channel for clean indoor inverter and DC/AC wiring finishes.', '20/40mm Flame-Retardant PVC Trunking · Snap-On Lid',
  2000, 1500, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/pvc_trunking_pipe.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-trunking-pipe-20-40', 80, 0, 12)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-16kwh-y', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 16kWh Y', 'ITEL-LFP-16KWH-Y',
  'High-capacity 16kWh Y-series Itel LiFePO4 lithium storage unit built for demanding residential and business energy setups.', '16kWh Y Series · LiFePO4 · High Discharge Rate · BMS Protected',
  2622000, 2280000, true,
  NULL,
  '60 Months Manufacturer Warranty', '/assets/products/lithium_battery_industrial.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-16kwh-y', 5, 0, 1)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-bulb-5w', 'cat-solar-accessories', 'Solar Accessories',
  '5W Energy-Saving LED Bulb', 'LGT-BULB-5W',
  'Low-wattage 5W bright LED bulb optimized to maximize battery runtime on inverter and solar home systems.', '5W LED · High Lumen Efficiency · Cool Daylight',
  1000, 700, true,
  NULL,
  'Branch Replacement Check', '/assets/products/led_light_bulb.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-bulb-5w', 200, 0, 30)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-5kwh-48v', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 5kWh / 48V', 'ITEL-LFP-5K48V',
  'Wall-mount / rack-ready 5kWh 48V Itel LiFePO4 battery designed for 48V hybrid inverters and residential solar.', '5kWh / 48V · LiFePO4 · CAN/RS485 BMS · Parallel Scalable',
  1046000, 910000, true,
  NULL,
  '60 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-5kwh-48v', 10, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-bolt-nut-screw', 'cat-solar-accessories', 'Solar Accessories',
  'Bolt, Nut & Screw Mounting Set', 'ACC-FASTENERS',
  'Galvanized / stainless steel bolt, nut, and washer fastener pack for solar rails, racks, and inverter brackets.', 'Corrosion-Resistant Solar Mounting Fasteners',
  750, 500, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/mounting_bolts_nuts.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-bolt-nut-screw', 200, 0, 30)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-lug-16mm', 'cat-solar-accessories', 'Solar Accessories',
  'Cable Lug 16mm', 'ACC-LUG-16MM',
  '16mm² copper crimp ring lug for secure, low-resistance battery and inverter terminal connections.', '16mm² Tinned Copper Crimp Terminal',
  350, 200, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/copper_cable_lug.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-lug-16mm', 250, 0, 40)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-ac-surge-protector', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'AC Surge Protector (SPD)', 'PROT-SPD-AC',
  'DIN-rail AC Surge Arrester guarding inverter AC inputs and building distribution boards against grid transients.', 'AC SPD Type 2 · High Discharge Capacity · DIN Rail Mount',
  7500, 6000, true,
  NULL,
  '12 Months', '/assets/products/surge_protector_spd.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-ac-surge-protector', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-invertek-wall-1-1kva-12v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Invertek Wall Mount Inverter 1.1kVA / 12V', 'INVTK-WM-1.1K12V',
  'Space-saving Invertek 1.1kVA 12V wall-mount inverter ideal for basic home lighting, TV, decoder, and laptop backup.', '1.1kVA / 12V · Wall Mount Form Factor · Smart Charging',
  106000, 92000, true,
  NULL,
  '12 Months Manufacturer Warranty', '/assets/products/wall_mount_inverter.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-invertek-wall-1-1kva-12v', 16, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-solar-streetlight', 'cat-solar-accessories', 'Solar Accessories',
  'All-in-One Solar Streetlight', 'LGT-STREET-AIO',
  'Integrated solar street light with motion sensor and wide beam optics for estates, roads, and commercial premises.', 'All-in-One Streetlight · PIR Motion Sensor · IP66 Weatherproof',
  35000, 30000, true,
  NULL,
  '12 Months', '/assets/products/all_in_one_streetlight.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-solar-streetlight', 25, 0, 5)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-lug-25mm', 'cat-solar-accessories', 'Solar Accessories',
  'Cable Lug 25mm', 'ACC-LUG-25MM',
  '25mm² heavy-duty copper battery cable lug for high-amperage inverter-to-battery interconnects.', '25mm² Tinned Copper Crimp Terminal',
  350, 200, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/copper_cable_lug.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-lug-25mm', 250, 0, 40)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-knife-switch', 'cat-solar-accessories', 'Solar Accessories',
  'Knife Switch (Changeover / Isolator)', 'ACC-KNIFE-SW',
  'Heavy-duty manual knife switch for reliable mechanical isolation and power changeover.', 'Copper Contact Blades · Insulated Handle · High Current Capacity',
  3800, 3000, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/manual_knife_switch.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-knife-switch', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-extension-4way-usb', 'cat-solar-accessories', 'Solar Accessories',
  '4-Way Extension Box with USB', 'ACC-EXT-4W-USB',
  'Heavy-duty 4-way power extension socket featuring built-in USB charging ports and master power switch.', '4 Universal Outlets + USB Charging Ports · Heavy Copper Flex',
  7800, 6500, true,
  NULL,
  '6 Months', '/assets/products/extension_box_usb.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-extension-4way-usb', 45, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-pattress-box', 'cat-solar-accessories', 'Solar Accessories',
  'Pattress Box', 'ACC-PATRESS-01',
  'Surface-mount PVC pattress backbox for installing wall sockets and switches neatly.', 'Standard PVC Pattress Box · Knock-Out Cable Entries',
  350, 200, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/pvc_pattress_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-pattress-box', 200, 0, 30)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-dc-surge-protector', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'DC Surge Protector (SPD)', 'PROT-SPD-DC',
  'Type 2 PV DC Surge Protection Device shielding inverters and MPPT controllers from lightning-induced DC surges.', 'DC SPD Type 2 · Replaceable Varistor Cartridges · Status Window',
  9800, 8000, true,
  NULL,
  '12 Months', '/assets/products/surge_protector_spd.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-dc-surge-protector', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-invertek-hybrid-2kva-12v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Invertek Hybrid Inverter 2kVA / 12V', 'INVTK-HYB-2K12V',
  '2kVA 12V Invertek hybrid solar inverter integrating AC charging and solar PV controller in one chassis.', '2kVA / 12V · Hybrid MPPT · Pure Sine Wave Output',
  250000, 218000, true,
  NULL,
  '18 Months Manufacturer Warranty', '/assets/products/invertek_wall_inverter.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-invertek-hybrid-2kva-12v', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-voltage-regulator', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'Voltage Regulator (AVS Protection)', 'PROT-VOLT-REG',
  'Automatic AC voltage protection & regulator safeguarding inverters and sensitive appliances from grid spikes and brownouts.', 'Over/Under Voltage Cutoff · Delay Timer · LED Indicator',
  9800, 8000, true,
  NULL,
  '12 Months', '/assets/products/voltage_regulator_unit.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-voltage-regulator', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-dc-6mm', 'cat-solar-cables', 'Solar Cables',
  'DC Solar Cable 6mm', 'CBL-DC-6MM',
  'Heavy-gauge 6mm² DC solar cable minimizing voltage drop over longer PV array roof runs.', '6mm² Tinned Copper · Weather & Heat Resistant · Low Voltage Drop',
  4500, 3800, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/dc_solar_cable.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-dc-6mm', 99, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-wall-socket', 'cat-solar-accessories', 'Solar Accessories',
  'Wall Socket', 'ACC-SOCKET-01',
  'Durable electrical wall socket outlet for clean inverter AC termination.', 'Switched Power Socket · Brass Contacts · Standard Wall Mount',
  1600, 1200, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/wall_socket_plug.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-wall-socket', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-dc-4mm', 'cat-solar-cables', 'Solar Cables',
  'DC Solar Cable 4mm', 'CBL-DC-4MM',
  'UV-resistant, double-insulated 4mm² PV DC copper solar cable for connecting solar panel strings to charge controllers and inverters.', '4mm² Tinned Copper · XLPO UV-Resistant Jacket · Rated up to 1500V DC',
  3200, 2700, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/dc_solar_cable.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-dc-4mm', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-2-56kwh', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 2.56kWh', 'ITEL-LFP-2.56KWH',
  '2.56kWh Itel lithium battery engineered for reliable daily cycling on 24V home solar installations.', '2.56kWh LiFePO4 Storage · Integrated BMS · High Cycle Life',
  629000, 547000, true,
  NULL,
  '36 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-2-56kwh', 12, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-breaker-box-6way', 'cat-surge-protection-devices', 'Surge Protection Devices',
  '6-Way Breaker Box', 'BOX-BRK-6WAY',
  '6-way solar protection distribution box accommodating dual DC strings, breakers, and SPD modules.', '6-Way DIN Rail Box · Clean Wall Mount Finish',
  4400, 3500, true,
  NULL,
  '12 Months', '/assets/products/breaker_distribution_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-breaker-box-6way', 45, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-power-go', 'cat-portable-power-stations', 'Portable Power Stations',
  'Itel Power Go', 'ITEL-PWR-GO',
  'Compact Itel All-In-One portable power station designed for phones, laptops, routers, LED lighting, and everyday essential backup.', 'Itel All-In-One Portable Unit · DC/USB/AC Backup · Plug & Play',
  88000, 75600, true,
  NULL,
  '12 Months Manufacturer Warranty', 'data:image/webp;base64,UklGRn4ZAABXRUJQVlA4WAoAAAAgAAAAgwMAVwIASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggkBcAABDvAJ0BKoQDWAI+VSqSRyOiJCEhcTiIgAqJaW7lVRrbvLaLfOUkp6yUfSD9SLEjrDnvr33GfjVb0Bpb3Sq6sceP0gaBzieDU4d4fHZeZ9uZ9uZ9tEVzXqQdrF5dNObxf+kWXF/4NPdL2/Z30vdNpK2RiQGQZ4b2wVfOFSTLhRdsB+sRhvC5RGG8KUecuLzPtzPYQIHxYz4j8ls39biey/LO9H4WVnRsaFvKndFXl1nWBssn2OhK16U/hdBgzCwMPkcR0t09J6qN6axyKqxM1ZkAuXQIDvbwofydzlxeZ9uZ9uZ9uZ9uhTKYOZ3PvdXfZ8ElM6+VhrbeNeND5tP/zxG4Q/Mx3+HJVt53f5qd79iNGh+UNqrirMUzLSClZzN4w3hSjzlxeZ9ubhoEneFiBh3oVias6+/B942Cny9CoCld4Uo85STbnjYOPj2tHj43SiXL6QFYfbmfbmfbmfbmfbm8zhHCiADXhyooFee1Lxt5TlxeZ9uZ9cmAyBXbrUoH8pb4uKEbzPtzPtzPtzPtzPy6M3QUKiBnDiZWb2hN0JNPtzPtzPtpIm1XPEIqH3EG1EgueBt5y4vM+3M+3M+3NC879sbUErrBEQ+fiFotVhunaDF8S2ULX7cgqDvEyI3IRBDClHnLi8z7cz7cz8zDz6FYHFsGneJexHAkQvJIF7asbmJsc1DIhF4jiGFKPOXF5n25n25nsLmcwc5iYaxu/gnGimgnRFvfuXMYhQkPZlH6nO+dB1I5DG1lavVl3kw71p9ZCOLaqO3S8YbwpR5y4vM+3M9Ys8iDtNl4Jx2lg0m9f0M55fBgiYbU/Fu1gKJKHGcZy93XHVg7ktHLxpCx4mcXcFT6YHopgrpNhsOOlYv3k6nVvB+Tikfo+jVpICB3kAFPtzPtzPtzPtzPzMTTiIVI/c6pPk075b6k+w66/ee5RpXDqEdrWJZQNWBdpIQhEezJdoIFBW824/8Zab4LRuI8z+TMyO0TstXQkO/27HResshmn5ql5ChOXF5n25n25n25oV3eSJLRK6ZRvGPVVCZcz16ol1od2cVhpoEtZBRZncsSIqRp0wCAOEYZLdi8z7cz7cz7c2cR0UnN5QFs8W4K0PFnmJTSdJ+mFvhDcMmt9QSyCLYct0FJgvn8+uCK54KNNCbpoMluxeZ9uZ9uZ9uZ+Q+0dCxtHnehVyQU+9mXdvMm02nee2eYyomV9Fh1zzPtzPtzPtzPtzPuQD96ebsXk8fXoeGWVcw+USz9e6MFDjcSGezY0HKdfFkFHnLi8z7cz7cz7c0MA3c9ucj+vGf1Pkj7ImO7OhydYKZG91zzPtzPtzPtzPtzPuIyPPGG8jnhzahieLw6FO3ZSRmJHwE8ebzPtzPtzPtzPtzPt1noPyNOgoaxmINjZdNUPyof4lKZcxZo+pAa++5lwWug9TKsI0hOXF5n25n25n25oYBtDl5n25n25uC5jugOhVghEKPOXF5n25n25n25uHqwdl5n25n25sitoSCQv05unLzPtzPtzPtzPtzatpyTApR5y4vMuYtrCZVtJpQsuBPyE5cXmfbmfbmfbmhPD2JiA7J4GtgQtpb23M10VAvLLVAJH1v7R5y4vM+3M+3M+3Nwp7xPTc7v9DDQgDrsOgitaiNbfwSVDJsn53kDU1jPTiOVDD6t/VQUgdHhT7cz7cz7cz7cz7dVV0KoOb6oASo03IsyWTTpR+zi6wu1K4EETDDEUB1PgRmtIPqVRP5Hd6r639o85cXmfbmfbmfbk9QpzwUeg3aL9shJfp31SEdF08L3UoClRVIhyIwrwsLU+3M+3M+3M+3M+3Muo7BBKWuPGTiqjxRCReXD14cwT4Oy8z7cz7cz7cz7cy5TBf/DT84xHZcvDIQEJ47wswJvTUDXsUo85cXmfbmfbmfbm4bQ5eZ7BaEgcE6p686Tx25n25n25n25n25n260BzS9ueaJbf+0fAoT1/+mQFV023fGG8KUecuLzPtzPtzQv6bYneGOCjzl3mPg60HxhvClHnLi8z7cz7cy4sYPxMY9x0hMv7o99TdbzelKnHMQ5eZ9uZ9uZ9uZ9ubVuGiaKilHnLdg9WqnwdaD4w3hSjzlxeZ9uZ9uZcmGZTeMFvJv0PC8e/BvN8T4Oy8z7cz7cz7cz7c0J+zomP0bp2aUioNYXW21857ZTsmp5fdt2LzPtzPtzPtzPtzK3jTkDD8DlgrRaXeHWG2iDl3Xd0u/6wOP7p0MfTCVZoRTWRaWSuZLdi8z7cz7cz7cz7aBVckeH6/MUmNZXN++qcTsSFWUWBbCVKGpoTX30keMuUQIu4/3hfhIzVQU5/709SB5tDirrPLzPtzPtzPtzPtzPr/HrOsecyjuLu7CIn4ojsazS4c8DSnp2fekUeAhoxaD6yMGP2ZVPuNak/l/cH5Y0cjl/q64T/pToJWDmLQFQiEWxu3vwCbQZk9iMYZxOrS3dipeB2BxH0pZcUHLjXCwSzOE0OlHnLi8z7cz7cz7cz8Ppl6EZVh+gobPknngqhCsuxls5qM9guGX4AhPPFqSw4ozGmFQ0ecuLzPtzKgAA/v8Nkcz/bp8Yya+8cDYqoF9z7z9P77eUiGgylyZVvjuQhDGcU1c7JUn5dmqEkPceOu7IgxHN2K3KozjxGjN8SYCpf0EbvY3h1P5BD/zNaxLTgciKdduo2phf6jtIIwRGZ++GQAWdDLGAADYk85AxG+41mwzX8bUwleLGVCn9r9tCc7Y6YZ2q7MwdYdxKLBWJCwmqCZmu6V4nlghvzbNBIr3GBR3s8mx7ocE++nKOdEUgoK1y+gqGVDYfqJORMKwxWwAVr7mIaVvSIsGbSSoJWhthgfupDf1ai9CWw7MEPn1KZ1cEri3CGNjP0Ao9DvMAHtNJfXD4ZuiaOJAI+gaXO26MGrhB/c1J4gnb80N83Zw58QxcrwStjqoiKigOfMvDuvm393Ji+DuRMDM3hhv04KSMFQ5LLtvIfVzOi+E1TPrPfyBqZprsu/kil8Sg824Qb2srYV41dWS+tdMpqOwXj6Ft0glMt+ouhnHaV6U95/yi0Me6oasZiiwwCpOL2ecoacay++c93H+nk8+fGKMj2UxhqnSEKCcf3+OIGOCQjAh0E/wDSGLkFQubzp1NjapGEWyJpn3crCPcGJgzEp5jOjSeZBIBkOowzGg+Q4AlmFMYraxnasqTWJQn05HzJDTcGXKvVpHTqgmEiMlI7Ki40eZ91+1R/fBiDmdBpKJjnuzKZtI/vlAxzRRzuNy2YE/t//8kh0L6ONoX2J20pHziCHjthp3AtlzY0IGvPt4lKkD50GCvWpnvYIuGzz4XdewxDw/wGi+PTUyAw5TqiYO7KaeeeNeVhm3tc+cy8ImOBqzGOuBAu4heszgAaJUOYEaqRw7nuAWgRI35BRCRgj7sbwqRCv0IWXtCVBZGpTzTP722VsmyO+RCIyZKI0QyO3gQZkOZcMgMx+Jz9yLD6ot3915LPua1dH3YkxZoUbbrVQtzF9J88mLCI/wx3Ad9zjBSQCosKLpD2c9bCLg4Ghh+bcJwf3m5myVvu8yXUg8eVk2qXORIpm4Dd+ZHizb8Wh5EfhjhntASb0tG00dKo85YFK7vYHTUFT26WwUaJUdDd/13joJhJw+mHE2czBVVZ4mgnxREjhN0EEVhF2N6wLHNvtEXazHedoy8RxVY7Fj697YyUbl3Vpn0WW0XWJehfAtGSisWeDOA3OcCgrfm2tbBWiJs8uVi+38UT3tblVjfA2xMpQBcrwrQxM3wEXX+SrnHgIu0T2mz4uUlhx4pPNUfXU2/2QM+phcoxIdeQScD9OKO7CU5AMIJJjxiZn/VOQlApdOMuCOB2QjShD+XUk0D56IIempUQTDZmw2FsT0JEw3bukHftCvfth8ge1gqVhlfseiDWg9NJIfzhSff5pd3yxkErm3sAj1469PBRrVE1jVXI9HIaOVjLja8Waoq7UYUH37lhO0JpGvAInvPy8gkmxpZEqVLncIDG3jYYIP68PfoDb3ev36G5EAKMU/aj0yHf6u9HKmupDtvE3mnSFnnY3wfisoIPoR+ZIbvtQZCdSNWZAysrXvnVGv0zZ5EUNhtKwmyvJkJj1G+6h1/U7/0Pr+U4F6QaPj344oGmLjsqGlI4hwUsxod3vQAKnv2GjCTDkAAEj0wvRbpz02je12eJpQU23ZD+mT20v87DN2U+VeI0a2jlgiN6OCx+e0K83oVrC96eOi0oaw9qcKyESjuGmIJJ3rRBz96+pgquUHdiEcymvuDvmpIVAc0g5GT0MVXii7CQ0YDztxzCAZ9283nGe6lf5w7XJKZdzPN6qRVTPetA4drp/NXIf2Mb5raQw8Ft4W1dDs1ywkCyE1aIHoEawgxZ84DZT4KHOT6G9cuw85zik313joyjd6TOPviMJsxS5YvtUUzrPGRNFqhn6mrJojwPJissyGkXa2kBuUFQLUH3v9ZfJqlCfTz0kyKOifWh6R7Y83QkcebSrC4BsN5nEjYs5puq+p7HK7sEbuWdAZfeC4sfLSsT0kuaJaM3tZ1XOll7+fs1Eo7qIc5wtkYcIJO4R6FsOWSvgOW306remi/ZvduLZA38E4j0ZdLVViAaySZNuTxWjK+utcvlxAgGyQlw8HGKj2ad9PQv3pTXXInDuXLyW1Y1IeTWg4xnirM/s79Qg3/XaB/xJEUaA6pg/vFIaXpatpOASjKDIUcEwAesLn8goES24v4Q9KsZuEoTGWRrQlYhliyDrLg17U3hqPKEtF0qOaZ8IBnOE0wlIfKB6WklrHvsyDvwzxjjR80jqE8qp7fgxqCIL4yb+mU8EmZO/OQcsrdJHQxgsZ73yb0q2cGanhR5dXQjMAfmnHGVmz9zVlcQmtJw0zxlNinmR+c2xTLwS2Td7ASuKN8DFZDk+xjNAB/oKDAgAXcEmQxKuFAy+lYJZFK1dqEQHY5ZYFaenUJpyIZ04+7S9ewU7llfcf9Z7pHT8ST1MFiNQEbkgPp7pEasoK3IruCcNwYG2Qnl0dELwYLoPI2dHAWl6oKDaEMi51GYK+BX3vdjShHYBrDseIYbORWdz7v/LRVnaU82GYeUC914Sy9pvsIoX4HAfJpaQ7g8XYLpE5OV3+9GTGoW9A1lZQO8hHvn+24Z4MCj8bssqsllI5HjsrZLz4r6KX19C+U6AKlrTRKs2cbTz66uRg0jk4CLOF22Y0GM9G473ooAU/2LBNkXlvCAfEYeUcoLjcOkMZSjRBy+p2afI/Y4++/oYhe2R226B1l0WSFLKj7l8+bJ6e7HdLH+0NnosvrzSb0fIdVLjSdFhLoCPzLX640r3NvYut6qVe3iW1BXs31BqIPqZXJpHlJR/80Nctd08Lxc04uboPpk4aRp4cu5euenQhlDsreun40yG6Rf9dBPkhCwyObyv9gmDcLRpUJ1SnMyVPX3aBcM/EIOVMwPgHjzdOpxICyFa+aj//49nvXDTfg0R17nIQsUJww50gdBAdnCfEqeH9xToA0zIEPzZaWqVOkEhAM6W9or/WH69av3TXJ/zvoCcDIgINjW3YdMqMWboJUhKiZRxWxAgO8zGjxvoQ3pn1Sk0fAi/uPVCuO6MfqwV/oFQm47sppPSZP9GMLFrampLh6mOzo48HNjY2/oe3W6Xsv0YJxePzlj1YoCQCtIIxwuHG+6PM8liexH0QNXS5o2y9U+KqrN3BpUNU4oHp0c9OAQWo7DB+H6Q8pqWS9xogDkcPM6ZUzroKRkaqPdRzCvvw3KgEIQjM4p2iDwoJTcxbcnC+qBNrGHkPRlf2Vr3xtDLWX/oNKA8Z7GBi9wRwSb4B3k2OlpNlbmSg9iBVuGg2O8NmzBQBUKJSiNKWhRhnZChqAGxbvM28zogUS0OtDhl+elNuZA5WgtZL9WWQg84+ya6lbubDgLIkXapYIj8VGysL+CAAS2MnT2jeAUdqx7LpUq+C45OBowkwY08mb2WkWjfgjVD7KmXCQa4LQthagfOcLnDndKu4DpMKk3GAh/xnZ0sQAHXnNuQTcNzNZsQE5ZvcsUjjTUdK68bRnkoCYp88cgF2XQYS+LWFjE9wkAFa+fTmOqa9rUDhUFaPvno0AyTkpEsoRJ2jeI1yDFPQEagAYRq7VFyaBsSsjFQ/snH9mzu62Q+3Pzl1DV8+5Fahw5mYuU3HD39iV4a0AW4M7AeLb4WTbVZdKIfJPwGJg5bXjsAk9uK9DtZ6uXqLc7LKqqgARKuhCFUDDXnLSCJar97iwgDC1Ck/uH24eTOb7YQn4Y5LaWuakgU9yxcMamELXVhzB6hFbIMG7L/MLsgrLsC+ZRHlkaPzMR9xLumdWDKuYdOGrdUA5fP71v8ksGckPTl3/THhCAZ6InHOuvMqHO2CE6J4vTapX3S7VAB75Y07JS27JtT9gZQwgk2yP+9drUzDpn/8s4NzDJoKvboeojmY2aqfty6N4dAetbFbrkHjo9UnrIAWPauRgjo1BvKrIIuM9ukTEqJD/t5VvRiBI09D0DszqpP/2iul/kIAG5hfvrnNf623ygOmpb/pWyu1lJx7yq3DaB1emNHZdprRHcxNrel0mQpYEA7QeTmmeH2/TrPUw34QjLb99Rkpg4t5Dtv6rhAeRA839NIjOa/sfVUHg7F5zUQ/xk/JpjdlJjo5zX49tVw9bIMmi+v8V16VIbb2IiDmXNLcZYrpQtV2EvD6E7Tb+fcuRSAGi6GqoTQ3HM/HFLQAEaSMwg83DTz+9naEksmeFh49Vhn239T3GyUaXRr+Gmdf3465qf2NXreKhqaI7+rI6gJgB6+1xhQZPht6tbdaU1YgTMXLrcAaCm6PdhPe+PxvADiTdATeNqX0z/xt8uXcMFVw83qOQr3V/g12uL7/uVrqvmzG5DgsJ/Tr2aQiQYfcSzVMLQ8bkXwLnRs9kGKsOIqObMmny1iqQ/P2Ohj8wS5eze+28YSK1cJ9P7Y1erp9U1P+kpTGYb3hMUdA5/8f/kpjn2S5J1zRpmxSnnley0t/DZkihvX6agNDlGSiXBKsr5qTa7tGvb23rLj3Hu7QQp7bIky7gwvAlBW2xRzNVbSwgCE+yD2JhKA6ygqyjs54F5gvDea3ouN8Y6sphC9pwgDflRQZgjxfnR/bg3+v+CvogfS0NWM+pZL9a0bqlvkdLK5Z2NlP1QGI12gBa3kCb4Mi//jB1iW2mZRfTrg+Y1QcZiWgc5J1shlCw6gQDTRDKiQgZ6yjVyZQlXJYah5Oe4flzZBgRgCe3ejYq/IT5EBZm+PvLPON29vIpukT2ABk+zDEA/mDsJL5s6slmuTPvNBfLBUniw18eMNwB05XUZfkHgEq+rA2w7BFgNBa/DDgGplsfPcLc5Apg+gfyQzUQs2GYAUSgFkg9q0xpJbiTneZT+YzMWoDDX9EwVbUADczD5qERl+tajjOEIo6qsyAABxOUBYE8oPl1WgcRB/+SXnCKKgCAoslmH6vSAHpJokAeP4QCeIIRiPw71kIDtcbxtzvJDLBSlPtHc+JIynBgL2JntgPReIQtmhSloGtOKFnidHQ5853kh9Yj6QgC0fT0hNxQY80/8tyfS9wKEsJ1MtCMmRLg5/Jzcz/nFGNgnEiNPGjMgMzczuDX3zFU8QoF1XxobNYEIMwcK1+pBuTdaSzUkYloWfMcfC+cRDqEOupxSVoYsWwQBfg0J1e3OCh79VP73TtiY3hXc8EMgQHbYuBMpUBphar/uFhEs4i/SkwheY9SDcBqF0y8lZQVGVPu8iVlodRMmwC2/5WSde8c8eUeXsBAKmkE75HuYDWJAjkE7Gk/mce1R7UycGui0ThbiSlQH+fjoHl9Ni/D+u3DrEYoaOzrTX5tebIXpqF6klw5AGb2UILRZJdnYGZP5bkByfK3DSBfRF0HCO9mq9IBTqdwScTVHQCO8MZVovOKpZVYGK7zI4I6AzyUJuencsYkPrwgYb56c31+k+CVsXDYMUeEVmOTioAAALqEIgbchh2Z6GyVY4zZQ4TntTytJoH7NPn7L6pDVTqPBXpNGtOOVvF9pt5JkP4AAAAA',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-power-go', 20, 0, 4)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-floodlight-300w', 'cat-solar-accessories', 'Solar Accessories',
  '300W Solar Flood Light', 'LGT-FLD-300W',
  'Heavy-duty 300W solar floodlight delivering ultra-bright wide-angle security lighting for estates and warehouses.', '300W High-Power LED · Long-Life Lithium Battery · Remote Timer',
  43000, 37000, true,
  NULL,
  '12 Months', '/assets/products/solar_led_floodlight.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-floodlight-300w', 20, 0, 4)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-dc-breaker-32a', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'DC Circuit Breaker 32A', 'PROT-DCB-32A',
  '32A 2-pole DC solar PV breaker providing reliable overcurrent and short-circuit isolation for panel strings.', '32A DC MCB · 2-Pole · 500V–1000V DC · DIN Rail Mount',
  6800, 5500, true,
  NULL,
  '12 Months', '/assets/products/din_circuit_breaker.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-dc-breaker-32a', 50, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-surface-light-6w', 'cat-solar-accessories', 'Solar Accessories',
  '6W LED Surface Light', 'LGT-SURF-6W',
  'Slim 6W surface-mounted LED ceiling panel light providing clean, low-power illumination for modern interiors.', '6W Surface LED Panel · Low Power Draw · Easy Ceiling Mount',
  2000, 1500, true,
  NULL,
  '6 Months', '/assets/products/led_surface_light.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-surface-light-6w', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-ac-2-5mm', 'cat-solar-cables', 'Solar Cables',
  'AC Electrical Cable 2.5mm', 'CBL-AC-2.5MM',
  'Standard 2.5mm² pure copper AC electrical cable for inverter output lighting and socket distribution circuits.', '2.5mm² Copper Conductor · PVC Flame-Retardant Insulation',
  800, 600, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/ac_electrical_cable.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-ac-2-5mm', 150, 0, 20)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-electrical-tape', 'cat-solar-accessories', 'Solar Accessories',
  'Electrical Insulation Tape', 'ACC-TAPE-INS',
  'High-dielectric PVC electrical insulation tape for neat DC/AC termination wrapping.', 'Flame-Retardant PVC Insulation Tape · High Adhesion',
  500, 300, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/electrical_insulation_tape.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-electrical-tape', 300, 0, 40)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-plug-13amps', 'cat-solar-accessories', 'Solar Accessories',
  '13 Amps Plug', 'ACC-PLUG-13A',
  'Standard 13A fused three-pin electrical plug for household inverter and appliance connections.', '13A Fused Plug · Heat-Resistant Housing',
  1500, 1100, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/wall_socket_plug.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-plug-13amps', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-12kva-48v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 12kVA / 48V', 'ITEL-INV-12K48V',
  'Flagship 12kVA 48V Itel hybrid inverter delivering maximum single-phase commercial solar output and resilience.', '12kVA / 48V · Heavy Commercial Load · Dual AC/Solar Input',
  1138000, 990000, true,
  NULL,
  '24 Months Manufacturer Warranty', '/assets/products/hybrid_inverter_unit.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-12kva-48v', 6, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-dc-breaker-63a', 'cat-surge-protection-devices', 'Surge Protection Devices',
  'DC Circuit Breaker 63A', 'PROT-DCB-63A',
  'High-capacity 63A 2-pole DC miniature circuit breaker for solar PV arrays and battery isolation.', '63A DC MCB · 2-Pole · Arc-Suppression Chamber · DIN Rail',
  7500, 6000, true,
  NULL,
  '12 Months', '/assets/products/din_circuit_breaker.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-dc-breaker-63a', 50, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-solar-camera-dual', 'cat-solar-accessories', 'Solar Accessories',
  'Dual-Lens Solar CCTV Camera', 'CAM-SOL-DUAL',
  'Off-grid dual-lens solar security camera with solar charging panel, night vision, and mobile app remote viewing.', 'Dual-Lens Wide + PTZ · Solar Powered · Night Vision & Two-Way Audio',
  58000, 50000, true,
  NULL,
  '12 Months', '/assets/products/solar_cctv_camera.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-solar-camera-dual', 15, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-power-go-pro', 'cat-portable-power-stations', 'Portable Power Stations',
  'Itel Power Go Pro', 'ITEL-PWR-GOPRO',
  'Upgraded Itel Power Go Pro all-in-one portable solar power station with expanded battery runtime for home office and field backup.', 'Itel All-In-One Pro · Expanded Storage · Fast Solar & AC Recharge',
  152000, 132000, true,
  NULL,
  '12 Months Manufacturer Warranty', '/assets/products/portable_power_go.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-power-go-pro', 15, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-breaker-box-9way', 'cat-surge-protection-devices', 'Surge Protection Devices',
  '9-Way Breaker Box', 'BOX-BRK-9WAY',
  '9-way distribution enclosure built for multi-circuit residential and commercial inverter protection boards.', '9-Way DIN Rail Enclosure · Neutral & Earth Busbar Ready',
  5500, 4500, true,
  NULL,
  '12 Months', '/assets/products/breaker_distribution_box.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-breaker-box-9way', 35, 0, 6)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-extension-4way-1-8mm', 'cat-solar-accessories', 'Solar Accessories',
  '4-Way 1.8mm Extension Box', 'ACC-EXT-4W-1.8',
  'Reinforced 4-way extension box wired with 1.8mm heavy-gauge cable for reliable inverter and workstation loads.', '4 Outlets · Thick 1.8mm Cable · Thermal Safety Switch',
  5500, 4500, true,
  NULL,
  '6 Months', '/assets/products/extension_box_usb.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-extension-4way-1-8mm', 50, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-ac-6mm', 'cat-solar-cables', 'Solar Cables',
  'AC Electrical Cable 6mm', 'CBL-AC-6MM',
  '6mm² high-current AC copper cable for 5kVA–12kVA inverter AC main feeders and changeover panels.', '6mm² Pure Copper · High Amperage Feeder Cable',
  1900, 1500, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/ac_electrical_cable.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-ac-6mm', 100, 0, 15)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-panel-410w', 'cat-solar-panels', 'Solar Panels',
  '410W Monocrystalline Solar Panel', 'PV-MONO-410W',
  'High-efficiency 410W monocrystalline solar PV module suitable for residential and commercial rooftop arrays.', '410W Peak Output · Monocrystalline Half-Cut Cells · IP68 Junction Box',
  110000, 95000, true,
  NULL,
  '25 Years Linear Output Warranty', '/assets/products/monocrystalline_solar_panel.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-panel-410w', 40, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-cable-ac-4mm', 'cat-solar-cables', 'Solar Cables',
  'AC Electrical Cable 4mm', 'CBL-AC-4MM',
  '4mm² copper AC power cable suited for inverter AC input/output lines and heavy distribution branches.', '4mm² Copper Conductor · Heavy-Duty AC Distribution Insulation',
  1200, 900, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/ac_electrical_cable.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-cable-ac-4mm', 120, 0, 20)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-invertek-wall-1-5kva-12v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Invertek Wall Mount Inverter 1.5kVA / 12V', 'INVTK-WM-1.5K12V',
  '1.5kVA 12V Invertek wall-mount inverter providing quiet, clean backup for apartments and retail kiosks.', '1.5kVA / 12V · Wall Mount · Automatic Voltage Regulation',
  134000, 116000, true,
  NULL,
  '12 Months Manufacturer Warranty', '/assets/products/wall_mount_inverter.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-invertek-wall-1-5kva-12v', 15, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-16kwh-4h', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 16kWh 4H', 'ITEL-LFP-16KWH-4H',
  'Industrial-strength 16kWh Itel 4H LiFePO4 battery bank for extended overnight backup on commercial and estate systems.', '16kWh 4H Series · LiFePO4 · Smart Active BMS Protection',
  2656000, 2310000, true,
  NULL,
  '60 Months Manufacturer Warranty', '/assets/products/lithium_battery_industrial.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-16kwh-4h', 5, 0, 1)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-8kva-48v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 8kVA / 48V', 'ITEL-INV-8K48V',
  '8kVA 48V Itel hybrid inverter tailored for large homes, offices, and inverter air-conditioning loads.', '8kVA / 48V · High Surge Capacity · LiFePO4 BMS Communication',
  820000, 713000, true,
  NULL,
  '24 Months Manufacturer Warranty', '/assets/products/hybrid_inverter_unit.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-8kva-48v', 8, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-invertek-hybrid-4-2kva-24v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Invertek Hybrid Inverter 4.2kVA / 24V', 'INVTK-HYB-4.2K24V',
  'High-output 4.2kVA 24V Invertek hybrid solar inverter supporting heavy appliances without needing 48V battery banks.', '4.2kVA / 24V · High-Efficiency MPPT · LCD Diagnostics',
  418000, 364000, true,
  NULL,
  '18 Months Manufacturer Warranty', '/assets/products/invertek_wall_inverter.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-invertek-hybrid-4-2kva-24v', 10, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-powertank-1000w', 'cat-solar-generators', 'Solar Generators',
  'Itel 1000W PowerTank', 'ITEL-PT-1000W',
  'High-capacity 1000W Itel All-In-One solar generator PowerTank engineered for home appliances, workstations, and small retail shops.', '1000W Pure Sine Wave AC Output · Integrated Solar Storage',
  690000, 600000, true,
  NULL,
  '12 Months Manufacturer Warranty', '/assets/products/solar_powertank_generator.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-powertank-1000w', 10, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-trunking-pipe-50-50', 'cat-solar-accessories', 'Solar Accessories',
  'Trunking Pipe 50/50', 'TRK-50-50',
  'Wide 50×50mm heavy-duty PVC wiring trunking for routing multiple solar DC and AC cables cleanly.', '50/50mm Heavy PVC Trunking · Clean Commercial Finish',
  3800, 3000, true,
  NULL,
  'Branch Quality Guarantee', '/assets/products/pvc_trunking_pipe.jpg',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-trunking-pipe-50-50', 60, 0, 10)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-5kwh-24v', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 5kWh / 24V', 'ITEL-LFP-5K24V',
  'High-capacity 5kWh 24V Itel LiFePO4 lithium battery optimized for 3kVA–4.2kVA 24V hybrid inverters.', '5kWh / 24V · LiFePO4 · Long Backup Runtime · Integrated BMS',
  1089000, 947000, true,
  NULL,
  '60 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  false, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-5kwh-24v', 10, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-inv-6kva-48v', 'cat-hybrid-inverters', 'Hybrid Inverters',
  'Itel Inverter 6kVA / 48V', 'ITEL-INV-6K48V',
  '6kVA 48V Itel hybrid solar inverter engineered for full residential homes and growing commercial operations.', '6kVA / 48V · Dual/High-Voltage MPPT · Smart Load Management',
  586000, 510000, true,
  NULL,
  '24 Months Manufacturer Warranty', 'data:image/webp;base64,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',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-inv-6kva-48v', 10, 0, 2)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-panel-itel-620w', 'cat-solar-panels', 'Solar Panels',
  'Itel 620W Solar Panel', 'ITEL-PV-620W',
  'High-wattage 620W Itel solar panel maximizing roof space harvesting for large hybrid inverters and lithium banks.', '620W High-Output PV · N-Type / Mono Half-Cell · High Wind/Load Rating',
  159000, 138000, true,
  NULL,
  '25 Years Linear Output Warranty', '/assets/products/monocrystalline_solar_panel.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-panel-itel-620w', 35, 0, 8)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();
INSERT INTO public.products (
  id, category_id, category, name, model, description, specs,
  price_ngn, installer_price_ngn, allow_instalment, monthly_markup_percent,
  warranty, image_url, is_best_seller, is_published, is_demo
) VALUES (
  'offnot-itel-bat-1-28kwh-100ah', 'cat-lithium-batteries', 'Lithium Batteries',
  'Itel Lithium Battery 12.8V 100Ah (1.28kWh)', 'ITEL-LFP-12V100AH',
  'Compact 12.8V 100Ah Itel LiFePO4 battery with integrated smart BMS for 12V inverter systems.', '12.8V 100Ah (1.28kWh) · LiFePO4 · 6000+ Deep Cycles · Smart BMS',
  242000, 210000, true,
  NULL,
  '36 Months Manufacturer Warranty', '/assets/products/lithium_battery_compact.jpg',
  true, true, false
)
ON CONFLICT (id) DO UPDATE SET
  category_id = EXCLUDED.category_id,
  category = EXCLUDED.category,
  name = EXCLUDED.name,
  model = EXCLUDED.model,
  description = EXCLUDED.description,
  specs = EXCLUDED.specs,
  price_ngn = EXCLUDED.price_ngn,
  installer_price_ngn = EXCLUDED.installer_price_ngn,
  allow_instalment = EXCLUDED.allow_instalment,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  warranty = EXCLUDED.warranty,
  image_url = EXCLUDED.image_url,
  is_best_seller = EXCLUDED.is_best_seller,
  is_published = EXCLUDED.is_published,
  updated_at = now();

INSERT INTO public.inventory (product_id, stock_quantity, reserved_quantity, low_stock_threshold)
VALUES ('offnot-itel-bat-1-28kwh-100ah', 14, 0, 3)
ON CONFLICT (product_id) DO UPDATE SET
  stock_quantity = EXCLUDED.stock_quantity,
  low_stock_threshold = EXCLUDED.low_stock_threshold,
  updated_at = now();

-- 7. SOLAR PACKAGES
INSERT INTO public.solar_packages (
  id, name, capacity_kva, inverter_capacity, battery_capacity, battery_technology,
  panel_quantity, panel_wattage, accessories_included, installation_details,
  warranty_info, load_capacity, description, price_ngn, instalment_surcharge_ngn,
  monthly_markup_percent, allowed_durations, initial_deposit_percent, admin_charge_percent,
  image_url, is_featured, is_published, assigned_user_id, assigned_user_email,
  assigned_user_name, is_special_customer_package, special_note, is_demo
) VALUES (
  'offnot-pkg-8kva-16kwh',
  'OFFNOT 8kVA + 16kWh Lithium Complete Solar System',
  '8kVA',
  'Itel 8kVA / 48V Hybrid Inverter',
  '16kWh Lithium Battery Bank',
  'Lithium Iron Phosphate (LiFePO4)',
  10,
  '550W Monocrystalline Solar Panels',
  'DC & AC Solar Cables, Circuit Breakers, DC/AC Surge Protectors, Mounting Hardware, Logistics & Installation',
  'End-to-end delivery, high-capacity 16kWh lithium bank commissioning, and load balancing after 100% payment.',
  'Official OFFNOT ENERGY & Manufacturer Warranty',
  '4–5 TVs, 6–8 fans, 40 lights, 2–3 fridges/deep freezers, washing machine, microwave, borehole pump & 2 overnight inverter ACs',
  'Upgraded 8kVA + 16kWh industrial-grade lithium storage system offering superior multi-room and overnight backup capacity.',
  5805000,
  100000,
  NULL,
  array[1,2,3,4]::integer[],
  0,
  0,
  'data:image/jpeg;base64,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',
  true,
  true,
  NULL,
  NULL,
  NULL,
  false,
  NULL,
  false
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  capacity_kva = EXCLUDED.capacity_kva,
  inverter_capacity = EXCLUDED.inverter_capacity,
  battery_capacity = EXCLUDED.battery_capacity,
  battery_technology = EXCLUDED.battery_technology,
  panel_quantity = EXCLUDED.panel_quantity,
  panel_wattage = EXCLUDED.panel_wattage,
  accessories_included = EXCLUDED.accessories_included,
  installation_details = EXCLUDED.installation_details,
  warranty_info = EXCLUDED.warranty_info,
  load_capacity = EXCLUDED.load_capacity,
  description = EXCLUDED.description,
  price_ngn = EXCLUDED.price_ngn,
  instalment_surcharge_ngn = EXCLUDED.instalment_surcharge_ngn,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  allowed_durations = EXCLUDED.allowed_durations,
  initial_deposit_percent = EXCLUDED.initial_deposit_percent,
  admin_charge_percent = EXCLUDED.admin_charge_percent,
  image_url = EXCLUDED.image_url,
  is_featured = EXCLUDED.is_featured,
  is_published = EXCLUDED.is_published,
  assigned_user_id = EXCLUDED.assigned_user_id,
  assigned_user_email = EXCLUDED.assigned_user_email,
  assigned_user_name = EXCLUDED.assigned_user_name,
  is_special_customer_package = EXCLUDED.is_special_customer_package,
  special_note = EXCLUDED.special_note,
  updated_at = now();
INSERT INTO public.solar_packages (
  id, name, capacity_kva, inverter_capacity, battery_capacity, battery_technology,
  panel_quantity, panel_wattage, accessories_included, installation_details,
  warranty_info, load_capacity, description, price_ngn, instalment_surcharge_ngn,
  monthly_markup_percent, allowed_durations, initial_deposit_percent, admin_charge_percent,
  image_url, is_featured, is_published, assigned_user_id, assigned_user_email,
  assigned_user_name, is_special_customer_package, special_note, is_demo
) VALUES (
  'offnot-pkg-1-5kva-enhanced',
  'OFFNOT 1.5kVA Enhanced Solar System (2 Panels)',
  '1.6kVA / 1.8kVA',
  '1.5kVA / 1.8kVA Hybrid Solar Inverter',
  '1 × Heavy-Duty Tubular Battery',
  'Tall Tubular Deep-Cycle',
  2,
  '620W Monocrystalline Panels (1,200W Array)',
  '15m DC 6mm Solar Cable, Circuit Breakers, Surge Protection, Panel Mounting Kit & Logistics',
  'Professional site survey, mounting, and commissioning by OFFNOT ENERGY technicians upon full payment completion.',
  'Official OFFNOT ENERGY & Manufacturer Warranty',
  '10–12 LED lights, 3 fans, 2 TVs, decoder, Wi-Fi router, laptops & POS terminal',
  'Expanded 2-panel 1.5kVA–1.8kVA system offering faster daytime charging and stronger overcast weather harvesting.',
  927500,
  35000,
  NULL,
  array[1,2,3,4]::integer[],
  0,
  0,
  'data:image/webp;base64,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',
  true,
  true,
  NULL,
  NULL,
  NULL,
  false,
  NULL,
  false
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  capacity_kva = EXCLUDED.capacity_kva,
  inverter_capacity = EXCLUDED.inverter_capacity,
  battery_capacity = EXCLUDED.battery_capacity,
  battery_technology = EXCLUDED.battery_technology,
  panel_quantity = EXCLUDED.panel_quantity,
  panel_wattage = EXCLUDED.panel_wattage,
  accessories_included = EXCLUDED.accessories_included,
  installation_details = EXCLUDED.installation_details,
  warranty_info = EXCLUDED.warranty_info,
  load_capacity = EXCLUDED.load_capacity,
  description = EXCLUDED.description,
  price_ngn = EXCLUDED.price_ngn,
  instalment_surcharge_ngn = EXCLUDED.instalment_surcharge_ngn,
  monthly_markup_percent = EXCLUDED.monthly_markup_percent,
  allowed_durations = EXCLUDED.allowed_durations,
  initial_deposit_percent = EXCLUDED.initial_deposit_percent,
  admin_charge_percent = EXCLUDED.admin_charge_percent,
  image_url = EXCLUDED.image_url,
  is_featured = EXCLUDED.is_featured,
  is_published = EXCLUDED.is_published,
  assigned_user_id = EXCLUDED.assigned_user_id,
  assigned_user_email = EXCLUDED.assigned_user_email,
  assigned_user_name = EXCLUDED.assigned_user_name,
  is_special_customer_package = EXCLUDED.is_special_customer_package,
  special_note = EXCLUDED.special_note,
  updated_at = now();

-- 8. BANNERS
INSERT INTO public.banners (
  id, title, subtitle, cta_text, cta_route, image_url, theme_variant, display_mode, sort_order, is_active
) VALUES (
  'ban_1795971896351', 'OFFNOT ENERGY Promotional Banner', '',
  'Explore Offers', 'packages', 'data:image/jpeg;base64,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',
  'emerald', 'image_only',
  1, true
)
ON CONFLICT (id) DO UPDATE SET
  title = EXCLUDED.title,
  subtitle = EXCLUDED.subtitle,
  cta_text = EXCLUDED.cta_text,
  cta_route = EXCLUDED.cta_route,
  image_url = EXCLUDED.image_url,
  theme_variant = EXCLUDED.theme_variant,
  display_mode = EXCLUDED.display_mode,
  sort_order = EXCLUDED.sort_order,
  is_active = EXCLUDED.is_active,
  updated_at = now();

-- 9. FEATURED SECTIONS
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_portable_power_stations', 'Portable Power Stations', 'Power Stations', 'data:image/webp;base64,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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_hybrid_inverters', 'Hybrid Inverters', 'Hybrid Inverters', 'data:image/webp;base64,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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_packages', 'Solar Packages', 'Packages', 'data:image/webp;base64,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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_lithium_batteries', 'Lithium Batteries', 'Lithium Batteries', 'data:image/jpeg;base64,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9IENbbz82vPlULdNsuqed2WbcyjuutmkW0HV65XeEzmOc0pnOgthqxy/iuUMMKhrk875xBFy+Btr/wDQHvF3Xd7puB2zV3drMM+8KYp2V/3XnffOMtM+9vs9fMu/zrP/ANbTEcpd9dRF8mC6A4k9N15pdplFvBHbbXTvz737rrfvtQs06n1Vtx5MZpEZxdRt5hl7tRnfLvjvvLjX/n/nbfb/AC/jvfLzz37zzzz/AN0880128980++/+8+//AP8AfbffbTTfffTf/8QAAv/aAAwDAQACAAMAAAAQ319Mocww9XzT/PbrIAw4w002zz7zLLNBNV191LCGK62/Oom6SMWsIoXi+sMgQMcy+OaS8HP/AC7QScaZQeSFhpBEGQTwBR6nTuAKFWruIPJGEqlgtjiJyw31ebSUNTffXkiHIYbRkRgek+LFEBZ8jhHAOECYoistgh417yWAaLviTy0/bLEYcuZT4GwMSUK2aqy69/FQccppmhpy53xW8fHNvzUfwhnGXToHmiDzDMsrHImtCxWdhJMosiiMo704wGm3AaZYw5U4MYV/CZAH/PAzc8TzonMNCJLJipskNmhw88yRTQTXGCgsjgUS1+2S90walvt/x+xGFNANIDgpiiNjsjO0wdUeYJNighF0YFCCGUfPKh/cbSutMDJPOCDpikjtnp6JywWdQPAiqkpWlGgqIhyR/SCsw/w0y290MHCIKACoqs1qm18ZdSdAqttvZDBwUON4aPOs5ww1BMEGHIKNChKghp2pol0xRSPKiighpXLIqgRRDTpIOvogla3w67MECEHiigltigsy1XcUIiioigcLgaUJihfMBzzwQ1JMOBBAKNIB/inmirzw52QbWZcWligfV0QFGT6BxZGIoUk111A9rLADhgtirsg9z1/zfVSJNtircKBClazVPMAYwSRcVDBkCLNDAIqhmvpgo/39xQVTVgihtYSPcwlVCG2dh30Blo/3UREJKBMDZpmkAQHr6QcVUAisridEOEQw4gvNCQQQReAMJBAJMAPGpiskFsy5i40aYZMkgjsrLOltL6Sj6KJni9+7x6KO1qEMpnvquiY+w91ww2SdNuqg7ILIQD4QPvgdaQVaBAAhjlghngojmpkm39944xfSTHTTQpBByRS+zvtDifPPKHIHsovhohusiqlovws5y8zwUQQfcAlj55FRvlM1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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_tubular_batteries', 'Tubular Batteries', 'Tubular Batteries', 'data:image/webp;base64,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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();
INSERT INTO public.featured_sections (id, key, label, image_url)
VALUES ('sec_solar_generators', 'Solar Generators', 'Solar Generators', 'data:image/webp;base64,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')
ON CONFLICT (key) DO UPDATE SET
  label = EXCLUDED.label,
  image_url = EXCLUDED.image_url,
  updated_at = now();

COMMIT;