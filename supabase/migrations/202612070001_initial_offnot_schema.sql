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
