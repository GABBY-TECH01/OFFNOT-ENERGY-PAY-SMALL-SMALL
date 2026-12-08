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
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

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
as $$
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
$$;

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
as $$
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
$$;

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
as $$
  select id from public.profiles where auth_user_id = auth.uid() limit 1;
$$;

create or replace function public.current_admin_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select a.role
  from public.admin_users a
  join public.profiles p on p.id = a.profile_id
  where p.auth_user_id = auth.uid()
    and a.active = true
    and p.disabled = false
  limit 1;
$$;

create or replace function public.is_active_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_admin_role() is not null;
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_admin_role() = 'super_admin'
      or (lower(coalesce(auth.jwt() ->> 'email', '')) = 'francisgabriel932@gmail.com'
          and coalesce((auth.jwt() ->> 'email_verified')::boolean, false) = true);
$$;

create or replace function public.is_manager_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_super_admin()
      or public.current_admin_role() in ('ceo', 'managing_director', 'manager');
$$;

create or replace function public.is_accounts_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_manager_or_above()
      or public.current_admin_role() = 'accounts_staff';
$$;

create or replace function public.is_sales_or_above()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_manager_or_above()
      or public.current_admin_role() in ('sales_rep', 'sales_staff');
$$;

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
as $$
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
$$;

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
as $$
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
$$;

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
as $$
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
$$;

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
as $$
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
$$;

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
as $$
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
$$;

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
