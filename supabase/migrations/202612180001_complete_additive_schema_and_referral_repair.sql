-- ============================================================================
-- OFFNOT ENERGY — COMPLETE ADDITIVE SCHEMA & REFERRAL REPAIR MIGRATION
-- Version: 202612180001
-- File: supabase/migrations/202612180001_complete_additive_schema_and_referral_repair.sql
-- Backup Copy: supabase/backups/202612180001_complete_additive_schema_and_referral_repair.sql
-- ============================================================================
-- EXECUTION STATUS: GENERATED LOCALLY — NOT YET EXECUTED ON LIVE SUPABASE
--
-- SAFETY GUARANTEES (ZERO DATA LOSS):
--   * Single explicit transaction (BEGIN; ... COMMIT;).
--   * Strictly ADDITIVE and IDEMPOTENT (safe to re-run multiple times).
--   * NO DROP TABLE, NO DROP SCHEMA, NO TRUNCATE, NO DELETE of business data.
--   * NO overwriting existing customers, staff, products, images, prices,
--     orders, payments, instalment plans, settings, 0% rates, or disabled
--     weekly options.
--   * Preserves historical referral & approval records using ON DELETE SET NULL.
--   * Strict dependency order: parent tables -> columns & FKs -> indexes ->
--     RLS & grants -> generator functions -> triggers -> backfills ->
--     realtime publication -> PostgREST schema reload.
-- ============================================================================

begin;

-- ============================================================================
-- 1. PREREQUISITE HELPER FUNCTIONS (NON-DESTRUCTIVE — ONLY IF MISSING)
-- ============================================================================
create or replace function public.offnot_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Safe helper fallback: phone normalization (only create if absent)
do $$
begin
  if to_regprocedure('public.normalize_phone_digits(text)') is null then
    execute $fn$
      create function public.normalize_phone_digits(p_raw text)
      returns text
      language plpgsql
      immutable
      set search_path = public
      as $body$
      declare
        v_digits text;
      begin
        v_digits := regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g');
        if v_digits = '' then return null; end if;
        if left(v_digits, 2) = '00' and length(v_digits) > 4 then
          v_digits := substr(v_digits, 3);
        end if;
        if length(v_digits) = 11 and left(v_digits, 1) = '0' then
          v_digits := '234' || substr(v_digits, 2);
        elsif length(v_digits) = 10 and left(v_digits, 1) in ('7', '8', '9') then
          v_digits := '234' || v_digits;
        end if;
        if length(v_digits) < 10 then return null; end if;
        return v_digits;
      end;
      $body$;
    $fn$;
  end if;
end $$;

-- ============================================================================
-- 2. PREREQUISITE ADDITIVE COLUMNS ON EXISTING CORE TABLES
-- ============================================================================
alter table if exists public.profiles
  add column if not exists firebase_uid text,
  add column if not exists phone_normalized text,
  add column if not exists profile_completed boolean not null default false,
  add column if not exists registration_source text not null default 'SELF_REGISTRATION',
  add column if not exists registered_by_staff_id uuid references public.profiles(id) on delete set null,
  add column if not exists registered_branch text not null default '',
  add column if not exists phone_verified boolean not null default false,
  add column if not exists waitlist_status text not null default 'ACTIVE',
  add column if not exists waitlist_joined_at timestamptz,
  add column if not exists launch_notified_at timestamptz,
  add column if not exists launch_sms_status text not null default '',
  add column if not exists launch_email_status text not null default '',
  add column if not exists disabled boolean not null default false,
  add column if not exists suspended_at timestamptz,
  add column if not exists suspended_reason text;

alter table if exists public.customers
  add column if not exists firebase_uid text,
  add column if not exists phone_normalized text,
  add column if not exists registration_source text not null default 'SELF_REGISTRATION',
  add column if not exists registered_by_staff_id uuid references public.profiles(id) on delete set null,
  add column if not exists registered_branch text not null default '',
  add column if not exists notes text not null default '',
  add column if not exists is_staff_account boolean not null default false,
  add column if not exists staff_classified_at timestamptz;

alter table if exists public.admin_users
  add column if not exists can_register_customers boolean not null default false;

alter table if exists public.store_settings
  add column if not exists instalment_pricing_config jsonb,
  add column if not exists min_product_instalment_ngn bigint not null default 100000;

alter table if exists public.orders
  add column if not exists duration_count integer not null default 1 check (duration_count between 1 and 52),
  add column if not exists original_product_price_ngn bigint,
  add column if not exists approved_service_charge_percent numeric(6,2) not null default 0 check (approved_service_charge_percent >= 0),
  add column if not exists service_charge_ngn bigint not null default 0 check (service_charge_ngn >= 0),
  add column if not exists pricing_snapshot jsonb,
  add column if not exists idempotency_key text;

create unique index if not exists idx_orders_user_idempotency_key
  on public.orders (user_id, idempotency_key)
  where idempotency_key is not null;

alter table if exists public.instalment_plans
  add column if not exists duration_count integer not null default 1 check (duration_count between 1 and 52),
  add column if not exists payment_frequency text not null default 'monthly' check (payment_frequency in ('monthly', 'weekly')),
  add column if not exists pricing_snapshot jsonb;

-- ============================================================================
-- 3. CREATE MISSING PARENT TABLES FIRST (STRICTLY ADDITIVE)
-- ============================================================================

-- 3A. Staff Referral Codes (Permanent Unique OFF-XXX-XXXXX)
create table if not exists public.staff_referral_codes (
  id text primary key default ('ref_' || replace(gen_random_uuid()::text, '-', '')),
  staff_profile_id uuid unique references public.profiles(id) on delete set null,
  staff_email text not null,
  staff_name text not null default '',
  staff_role text not null default 'ad_hoc_staff',
  branch text not null default 'Head Office',
  referral_code text not null,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  deactivated_by uuid references public.profiles(id) on delete set null,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_staff_referral_code_format check (
    length(trim(referral_code)) >= 6 and referral_code = upper(trim(referral_code))
  )
);

-- 3B. Customer Referral Codes (Permanent Unique OFF-CUS-XXXXX)
--     Nullable customer_profile_id + ON DELETE SET NULL preserves history.
create table if not exists public.customer_referral_codes (
  id text primary key default ('cref_' || replace(gen_random_uuid()::text, '-', '')),
  customer_profile_id uuid unique references public.profiles(id) on delete set null,
  customer_email text,
  customer_name text not null default '',
  referral_code text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_customer_referral_code_format check (
    length(trim(referral_code)) >= 6 and referral_code = upper(trim(referral_code))
  )
);

-- 3C. Immutable Customer Registration Attributions Ledger
--     Nullable customer_profile_id + ON DELETE SET NULL preserves attribution history.
create table if not exists public.customer_registration_attributions (
  id text primary key default ('attr_' || replace(gen_random_uuid()::text, '-', '')),
  customer_profile_id uuid references public.profiles(id) on delete set null,
  customer_name text not null,
  customer_phone text not null,
  customer_phone_normalized text not null,
  customer_email text,
  customer_type text not null default 'end_user' check (customer_type in ('end_user', 'installer')),
  staff_profile_id uuid references public.profiles(id) on delete set null,
  staff_name text not null default '',
  staff_email text not null default '',
  staff_role text not null default '',
  branch text not null default '',
  registration_source text not null default 'STAFF_ASSISTED',
  activation_status text not null default 'PENDING_ACTIVATION' check (activation_status in ('PENDING_ACTIVATION', 'ACTIVATED', 'DUPLICATE_ATTEMPT')),
  activated_at timestamptz,
  notes text not null default '',
  referral_code_used text,
  referral_code_id text references public.staff_referral_codes(id) on delete set null,
  customer_referral_code_id text references public.customer_referral_codes(id) on delete set null,
  referral_owner_type text check (referral_owner_type in ('staff', 'customer')),
  referrer_profile_id uuid references public.profiles(id) on delete set null,
  waitlist_status text,
  account_status text,
  created_at timestamptz not null default now()
);

-- 3D. Hashed Expiring OTP Activation Tokens (service_role ONLY)
create table if not exists public.customer_activation_tokens (
  id text primary key default ('act_' || replace(gen_random_uuid()::text, '-', '')),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  phone_normalized text not null,
  otp_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  consumed_at timestamptz,
  created_by_staff_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 3E. Sales Rep Product & Price Change Approval Requests (ON DELETE SET NULL)
create table if not exists public.product_change_requests (
  id text primary key default ('pcr_' || replace(gen_random_uuid()::text, '-', '')),
  product_id text references public.products(id) on delete set null,
  product_name text not null default '',
  product_model text,
  requested_by_profile_id uuid references public.profiles(id) on delete set null,
  requested_by_name text not null,
  requested_by_email text not null,
  requested_by_role text not null,
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  reason text not null,
  original_snapshot jsonb not null default '{}'::jsonb,
  proposed_changes jsonb not null default '{}'::jsonb,
  base_updated_at timestamptz,
  reviewed_by_profile_id uuid references public.profiles(id) on delete set null,
  reviewed_by_name text,
  reviewed_by_email text,
  reviewed_by_role text,
  reviewed_at timestamptz,
  rejection_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3F. Pricing Rate Audit Logs (matches server.ts & StoreContext.tsx)
create table if not exists public.pricing_rate_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  actor_role text not null default '',
  previous_config jsonb,
  new_config jsonb not null,
  change_summary text not null default '',
  created_at timestamptz not null default now()
);

-- 3G. Ensure payment verification & launch audit tables exist if Phase 2 was partial
create table if not exists public.payment_verification_audit (
  id text primary key default ('pva_' || replace(gen_random_uuid()::text, '-', '')),
  order_id text references public.orders(id) on delete set null,
  payment_transaction_id text,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  actor_role text not null default '',
  action text not null default 'VERIFY',
  previous_status text,
  new_status text,
  amount_ngn bigint,
  notes text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.launch_audit_logs (
  id text primary key default ('la_' || replace(gen_random_uuid()::text, '-', '')),
  action text not null,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  actor_role text not null default '',
  details text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.launch_notification_jobs (
  id text primary key default ('lnj_' || replace(gen_random_uuid()::text, '-', '')),
  profile_id uuid references public.profiles(id) on delete set null,
  customer_email text,
  customer_phone text,
  channel text not null default 'email',
  status text not null default 'PENDING',
  attempts integer not null default 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_categories (
  id text primary key default ('cat_' || replace(gen_random_uuid()::text, '-', '')),
  name text unique not null,
  slug text unique not null,
  description text not null default '',
  image_url text not null default '',
  display_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 4. ADD MISSING REFERRAL COLUMNS & SAFE ON DELETE SET NULL FOREIGN KEYS
--    (Executed strictly AFTER parent tables exist)
-- ============================================================================
alter table public.staff_referral_codes
  add column if not exists staff_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists staff_name text not null default '',
  add column if not exists staff_role text not null default 'ad_hoc_staff',
  add column if not exists branch text not null default 'Head Office',
  add column if not exists is_active boolean not null default true,
  add column if not exists created_by uuid references public.profiles(id) on delete set null,
  add column if not exists deactivated_by uuid references public.profiles(id) on delete set null,
  add column if not exists deactivated_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

alter table public.customer_referral_codes
  alter column customer_profile_id drop not null,
  alter column customer_email drop not null;

alter table public.customer_referral_codes
  add column if not exists customer_name text not null default '',
  add column if not exists is_active boolean not null default true,
  add column if not exists updated_at timestamptz not null default now();

alter table public.product_change_requests
  alter column product_id drop not null;

alter table public.customer_registration_attributions
  alter column customer_profile_id drop not null;

alter table public.customer_registration_attributions
  add column if not exists referral_code_used text,
  add column if not exists referral_code_id text references public.staff_referral_codes(id) on delete set null,
  add column if not exists customer_referral_code_id text references public.customer_referral_codes(id) on delete set null,
  add column if not exists referral_owner_type text check (referral_owner_type in ('staff', 'customer')),
  add column if not exists referrer_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists waitlist_status text,
  add column if not exists account_status text;

alter table public.profiles
  add column if not exists referral_code_used text,
  add column if not exists referral_code_id text references public.staff_referral_codes(id) on delete set null,
  add column if not exists customer_referral_code_id text references public.customer_referral_codes(id) on delete set null,
  add column if not exists referral_owner_type text check (referral_owner_type in ('staff', 'customer')),
  add column if not exists referrer_profile_id uuid references public.profiles(id) on delete set null;

alter table public.customers
  add column if not exists referral_code_used text,
  add column if not exists referral_code_id text references public.staff_referral_codes(id) on delete set null,
  add column if not exists customer_referral_code_id text references public.customer_referral_codes(id) on delete set null,
  add column if not exists referral_owner_type text check (referral_owner_type in ('staff', 'customer')),
  add column if not exists referrer_profile_id uuid references public.profiles(id) on delete set null;

-- Upgrade any legacy ON DELETE CASCADE FK on historical referral/approval tables -> ON DELETE SET NULL
do $$
declare
  v_fk record;
begin
  -- customer_referral_codes.customer_profile_id
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_referral_codes'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
      and con.confdeltype <> 'n'
  loop
    execute format('alter table public.customer_referral_codes drop constraint %I', v_fk.conname);
  end loop;
  if not exists (
    select 1 from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_referral_codes'::regclass
      and con.contype = 'f' and att.attname = 'customer_profile_id' and con.confdeltype = 'n'
  ) then
    alter table public.customer_referral_codes
      add constraint fk_customer_referral_codes_profile
      foreign key (customer_profile_id) references public.profiles(id) on delete set null;
  end if;

  -- product_change_requests.product_id
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.product_change_requests'::regclass
      and con.contype = 'f'
      and att.attname = 'product_id'
      and con.confdeltype <> 'n'
  loop
    execute format('alter table public.product_change_requests drop constraint %I', v_fk.conname);
  end loop;
  if not exists (
    select 1 from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.product_change_requests'::regclass
      and con.contype = 'f' and att.attname = 'product_id' and con.confdeltype = 'n'
  ) then
    alter table public.product_change_requests
      add constraint fk_product_change_requests_product
      foreign key (product_id) references public.products(id) on delete set null;
  end if;

  -- customer_registration_attributions.customer_profile_id
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_registration_attributions'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
      and con.confdeltype <> 'n'
  loop
    execute format('alter table public.customer_registration_attributions drop constraint %I', v_fk.conname);
  end loop;
  if not exists (
    select 1 from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_registration_attributions'::regclass
      and con.contype = 'f' and att.attname = 'customer_profile_id' and con.confdeltype = 'n'
  ) then
    alter table public.customer_registration_attributions
      add constraint fk_reg_attr_customer_profile
      foreign key (customer_profile_id) references public.profiles(id) on delete set null;
  end if;
end $$;

-- Update registration_source CHECK constraints safely to include CUSTOMER_REFERRAL
do $$
declare
  v_con record;
begin
  for v_con in
    select conname, conrelid::regclass::text as tbl
    from pg_constraint
    where contype = 'c'
      and conrelid in (
        'public.profiles'::regclass,
        'public.customers'::regclass,
        'public.customer_registration_attributions'::regclass
      )
      and pg_get_constraintdef(oid) ilike '%registration_source%'
  loop
    execute format('alter table %s drop constraint if exists %I', v_con.tbl, v_con.conname);
  end loop;
end $$;

alter table public.profiles
  add constraint profiles_registration_source_check
  check (registration_source in ('SELF_REGISTRATION', 'STAFF_ASSISTED', 'CUSTOMER_REFERRAL', 'WAITLIST', 'LEGACY_MIGRATION'));

alter table public.customers
  add constraint customers_registration_source_check
  check (registration_source in ('SELF_REGISTRATION', 'STAFF_ASSISTED', 'CUSTOMER_REFERRAL', 'WAITLIST', 'LEGACY_MIGRATION'));

alter table public.customer_registration_attributions
  add constraint reg_attr_registration_source_check
  check (registration_source in ('SELF_REGISTRATION', 'STAFF_ASSISTED', 'CUSTOMER_REFERRAL', 'WAITLIST', 'LEGACY_MIGRATION'));

-- ============================================================================
-- 5. INDEXES, ROW-LEVEL SECURITY (RLS) & LEAST-PRIVILEGE GRANTS
-- ============================================================================

-- staff_referral_codes
create unique index if not exists uidx_staff_referral_codes_upper_code
  on public.staff_referral_codes (upper(referral_code));
create unique index if not exists uidx_staff_referral_codes_lower_email
  on public.staff_referral_codes (lower(staff_email));
create index if not exists idx_staff_referral_codes_active_role
  on public.staff_referral_codes (is_active, staff_role);

alter table public.staff_referral_codes enable row level security;
revoke all on table public.staff_referral_codes from public, anon;
revoke insert, update, delete on table public.staff_referral_codes from authenticated;
grant select on table public.staff_referral_codes to authenticated;
grant all on table public.staff_referral_codes to service_role;

drop policy if exists "staff_referral_codes_select_own_or_mgmt" on public.staff_referral_codes;
create policy "staff_referral_codes_select_own_or_mgmt" on public.staff_referral_codes
for select to authenticated
using (
  (
    to_regprocedure('public.current_profile_id()') is not null
    and staff_profile_id = public.current_profile_id()
  )
  or lower(staff_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  or (
    to_regprocedure('public.is_manager_or_above()') is not null
    and public.is_manager_or_above()
  )
);

-- customer_referral_codes
create unique index if not exists uidx_customer_referral_codes_upper_code
  on public.customer_referral_codes (upper(referral_code));
drop index if exists public.uidx_customer_referral_codes_lower_email;
create unique index if not exists uidx_customer_referral_codes_lower_email
  on public.customer_referral_codes (lower(customer_email))
  where customer_email is not null and btrim(customer_email) <> '';

alter table public.customer_referral_codes enable row level security;
revoke all on table public.customer_referral_codes from public, anon;
revoke insert, update, delete on table public.customer_referral_codes from authenticated;
grant select on table public.customer_referral_codes to authenticated;
grant all on table public.customer_referral_codes to service_role;

drop policy if exists "customer_referral_codes_select_own_or_mgmt" on public.customer_referral_codes;
create policy "customer_referral_codes_select_own_or_mgmt" on public.customer_referral_codes
for select to authenticated
using (
  (
    to_regprocedure('public.current_profile_id()') is not null
    and customer_profile_id = public.current_profile_id()
  )
  or (
    customer_email is not null
    and btrim(customer_email) <> ''
    and lower(customer_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  or (
    to_regprocedure('public.is_manager_or_above()') is not null
    and public.is_manager_or_above()
  )
);

-- customer_registration_attributions
create index if not exists idx_reg_attr_staff_created
  on public.customer_registration_attributions (staff_profile_id, created_at desc);
create index if not exists idx_reg_attr_phone
  on public.customer_registration_attributions (customer_phone_normalized, created_at desc);
create index if not exists idx_reg_attr_source_status
  on public.customer_registration_attributions (registration_source, activation_status, created_at desc);
create index if not exists idx_reg_attr_referral_code_id
  on public.customer_registration_attributions (referral_code_id, created_at desc);
create index if not exists idx_reg_attr_customer_referral_code_id
  on public.customer_registration_attributions (customer_referral_code_id, created_at desc)
  where customer_referral_code_id is not null;
create index if not exists idx_reg_attr_referrer_profile_id
  on public.customer_registration_attributions (referrer_profile_id, created_at desc)
  where referrer_profile_id is not null;
create index if not exists idx_reg_attr_upper_referral_code
  on public.customer_registration_attributions (upper(referral_code_used), created_at desc)
  where referral_code_used is not null;
create index if not exists idx_reg_attr_customer_profile_id
  on public.customer_registration_attributions (customer_profile_id, created_at desc);

alter table public.customer_registration_attributions enable row level security;
revoke all on table public.customer_registration_attributions from public, anon;
revoke insert, update, delete on table public.customer_registration_attributions from authenticated;
grant select on table public.customer_registration_attributions to authenticated;
grant all on table public.customer_registration_attributions to service_role;

drop policy if exists "reg_attr_select_scoped" on public.customer_registration_attributions;
create policy "reg_attr_select_scoped" on public.customer_registration_attributions
for select to authenticated
using (
  (
    to_regprocedure('public.can_staff_view_registration_reports()') is not null
    and public.can_staff_view_registration_reports()
  )
  or (
    to_regprocedure('public.is_manager_or_above()') is not null
    and public.is_manager_or_above()
  )
  or (
    to_regprocedure('public.current_profile_id()') is not null
    and (
      staff_profile_id = public.current_profile_id()
      or referrer_profile_id = public.current_profile_id()
    )
  )
);

-- customer_activation_tokens (server service_role ONLY)
create index if not exists idx_activation_tokens_phone_active
  on public.customer_activation_tokens (phone_normalized, created_at desc)
  where consumed_at is null;
alter table public.customer_activation_tokens enable row level security;
revoke all on table public.customer_activation_tokens from public, anon, authenticated;
grant all on table public.customer_activation_tokens to service_role;

-- product_change_requests
create index if not exists idx_pcr_status_created
  on public.product_change_requests (status, created_at desc);
create index if not exists idx_pcr_product_created
  on public.product_change_requests (product_id, created_at desc);
create index if not exists idx_pcr_requester_email_created
  on public.product_change_requests (lower(requested_by_email), created_at desc);

alter table public.product_change_requests enable row level security;
revoke all on table public.product_change_requests from public, anon;
revoke update, delete on table public.product_change_requests from authenticated;
grant select, insert on table public.product_change_requests to authenticated;
grant all on table public.product_change_requests to service_role;

drop policy if exists "pcr_select_own_or_mgmt" on public.product_change_requests;
create policy "pcr_select_own_or_mgmt" on public.product_change_requests
for select to authenticated
using (
  (to_regprocedure('public.is_manager_or_above()') is not null and public.is_manager_or_above())
  or (
    to_regprocedure('public.is_sales_or_above()') is not null
    and public.is_sales_or_above()
    and (
      (to_regprocedure('public.current_profile_id()') is not null and requested_by_profile_id = public.current_profile_id())
      or lower(requested_by_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

drop policy if exists "pcr_sales_insert_pending" on public.product_change_requests;
create policy "pcr_sales_insert_pending" on public.product_change_requests
for insert to authenticated
with check (
  (to_regprocedure('public.is_sales_or_above()') is not null and public.is_sales_or_above())
  and (
    requested_by_profile_id is null
    or (to_regprocedure('public.current_profile_id()') is not null and requested_by_profile_id = public.current_profile_id())
  )
  and status = 'PENDING'
  and length(trim(reason)) >= 3
);

-- pricing_rate_audit_logs
create index if not exists idx_pricing_rate_audit_created
  on public.pricing_rate_audit_logs (created_at desc);
alter table public.pricing_rate_audit_logs enable row level security;
revoke all on table public.pricing_rate_audit_logs from public, anon;
grant select, insert on table public.pricing_rate_audit_logs to authenticated;
grant all on table public.pricing_rate_audit_logs to service_role;

drop policy if exists "pricing_audit_staff_select" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_select" on public.pricing_rate_audit_logs
for select to authenticated
using (
  (to_regprocedure('public.is_manager_or_above()') is not null and public.is_manager_or_above())
  or (to_regprocedure('public.is_super_admin()') is not null and public.is_super_admin())
);

drop policy if exists "pricing_audit_staff_insert" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_insert" on public.pricing_rate_audit_logs
for insert to authenticated
with check (
  (to_regprocedure('public.is_manager_or_above()') is not null and public.is_manager_or_above())
  or (to_regprocedure('public.is_super_admin()') is not null and public.is_super_admin())
);

-- Lock down internal audit/job tables from anon
alter table public.payment_verification_audit enable row level security;
revoke all on table public.payment_verification_audit from public, anon;
grant all on table public.payment_verification_audit to service_role;

alter table public.launch_audit_logs enable row level security;
revoke all on table public.launch_audit_logs from public, anon;
grant all on table public.launch_audit_logs to service_role;

alter table public.launch_notification_jobs enable row level security;
revoke all on table public.launch_notification_jobs from public, anon;
grant all on table public.launch_notification_jobs to service_role;

alter table public.product_categories enable row level security;
grant select on table public.product_categories to anon, authenticated;
grant all on table public.product_categories to service_role;

-- updated_at triggers (preserving existing trigger functions)
do $$
declare
  v_fn text;
begin
  if exists (select 1 from pg_proc where proname = 'touch_updated_at' and pronamespace = 'public'::regnamespace) then
    v_fn := 'public.touch_updated_at()';
  elsif exists (select 1 from pg_proc where proname = 'set_updated_at' and pronamespace = 'public'::regnamespace) then
    v_fn := 'public.set_updated_at()';
  else
    v_fn := 'public.offnot_touch_updated_at()';
  end if;

  drop trigger if exists trg_staff_referral_codes_updated_at on public.staff_referral_codes;
  execute format('create trigger trg_staff_referral_codes_updated_at before update on public.staff_referral_codes for each row execute function %s', v_fn);

  drop trigger if exists trg_customer_referral_codes_updated_at on public.customer_referral_codes;
  execute format('create trigger trg_customer_referral_codes_updated_at before update on public.customer_referral_codes for each row execute function %s', v_fn);

  drop trigger if exists trg_product_change_requests_updated_at on public.product_change_requests;
  execute format('create trigger trg_product_change_requests_updated_at before update on public.product_change_requests for each row execute function %s', v_fn);
end $$;

-- ============================================================================
-- 6. REFERRAL CODE GENERATOR FUNCTIONS (CREATED STRICTLY AFTER TABLES)
-- ============================================================================
create or replace function public.generate_offnot_referral_code(p_role text)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_prefix text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_suffix text := '';
  v_i integer;
  v_candidate text;
begin
  v_prefix := case lower(coalesce(p_role, ''))
    when 'ad_hoc_staff' then 'ADH'
    when 'sales_rep' then 'SLS'
    when 'sales_staff' then 'SLS'
    when 'technician' then 'TCH'
    when 'accounts_staff' then 'ACC'
    when 'manager' then 'MGR'
    when 'managing_director' then 'MDX'
    when 'ceo' then 'CEO'
    when 'super_admin' then 'SUP'
    else 'STF'
  end;

  loop
    v_suffix := '';
    for v_i in 1..5 loop
      v_suffix := v_suffix || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1);
    end loop;
    v_candidate := 'OFF-' || v_prefix || '-' || v_suffix;
    exit when not exists (
      select 1 from public.staff_referral_codes where upper(referral_code) = upper(v_candidate)
    ) and not exists (
      select 1 from public.customer_referral_codes where upper(referral_code) = upper(v_candidate)
    );
  end loop;

  return v_candidate;
end;
$$;

create or replace function public.generate_offnot_customer_referral_code()
returns text
language plpgsql
set search_path = public
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_suffix text := '';
  v_i integer;
  v_candidate text;
begin
  loop
    v_suffix := '';
    for v_i in 1..5 loop
      v_suffix := v_suffix || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1);
    end loop;
    v_candidate := 'OFF-CUS-' || v_suffix;
    exit when not exists (
      select 1 from public.customer_referral_codes where upper(referral_code) = upper(v_candidate)
    ) and not exists (
      select 1 from public.staff_referral_codes where upper(referral_code) = upper(v_candidate)
    );
  end loop;

  return v_candidate;
end;
$$;

-- ============================================================================
-- 7. NON-DESTRUCTIVE BACKFILLS & AUTO-PROVISION TRIGGER
-- ============================================================================

-- 7A. Provision missing staff_referral_codes for existing admin_users
do $$
declare
  rec record;
  v_code text;
begin
  for rec in
    select
      au.profile_id,
      lower(trim(au.email)) as staff_email,
      coalesce(nullif(trim(au.display_name), ''), split_part(lower(trim(au.email)), '@', 1)) as staff_name,
      coalesce(nullif(trim(au.role), ''), 'sales_rep') as staff_role,
      coalesce(nullif(trim(au.branch), ''), 'Head Office') as branch,
      coalesce(au.active, true) as is_active
    from public.admin_users au
    where au.email is not null
      and trim(au.email) <> ''
      and not exists (
        select 1 from public.staff_referral_codes src
        where lower(src.staff_email) = lower(trim(au.email))
           or (au.profile_id is not null and src.staff_profile_id = au.profile_id)
      )
  loop
    v_code := public.generate_offnot_referral_code(rec.staff_role);
    insert into public.staff_referral_codes (
      staff_profile_id,
      staff_email,
      staff_name,
      staff_role,
      branch,
      referral_code,
      is_active
    )
    values (
      rec.profile_id,
      rec.staff_email,
      rec.staff_name,
      rec.staff_role,
      rec.branch,
      v_code,
      rec.is_active
    )
    on conflict do nothing;
  end loop;
end $$;

-- 7B. Auto-provision customer referral code trigger on public.profiles
create or replace function public.provision_customer_referral_code_for_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_name text;
  v_is_staff boolean := false;
  v_code text;
begin
  if coalesce(new.disabled, false) = true then
    return new;
  end if;

  v_email := nullif(lower(trim(coalesce(new.email, ''))), '');

  if v_email like '%@offnotenergy.com'
     or v_email = 'francisgabriel932@gmail.com'
     or exists (
       select 1 from public.admin_users au
       where au.profile_id = new.id
          or (v_email is not null and lower(trim(au.email)) = v_email)
     )
     or exists (
       select 1 from public.customers c
       where c.profile_id = new.id
         and coalesce(c.is_staff_account, false) = true
     ) then
    v_is_staff := true;
  end if;

  if v_is_staff then
    return new;
  end if;

  v_name := left(
    coalesce(
      nullif(trim(coalesce(new.display_name, '')), ''),
      case when v_email is not null then split_part(v_email, '@', 1) else null end,
      'OFFNOT Customer'
    ),
    120
  );

  if exists (
    select 1 from public.customer_referral_codes crc
    where crc.customer_profile_id = new.id
       or (v_email is not null and lower(trim(crc.customer_email)) = v_email)
  ) then
    update public.customer_referral_codes
    set
      customer_profile_id = coalesce(customer_profile_id, new.id),
      customer_email = coalesce(nullif(trim(customer_email), ''), v_email),
      customer_name = case when nullif(trim(customer_name), '') is null then v_name else customer_name end,
      updated_at = now()
    where customer_profile_id = new.id
       or (v_email is not null and lower(trim(customer_email)) = v_email);
    return new;
  end if;

  v_code := public.generate_offnot_customer_referral_code();

  insert into public.customer_referral_codes (
    customer_profile_id,
    customer_email,
    customer_name,
    referral_code,
    is_active
  )
  values (
    new.id,
    v_email,
    v_name,
    v_code,
    true
  )
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists trg_profiles_provision_customer_referral on public.profiles;
create trigger trg_profiles_provision_customer_referral
after insert or update of email, display_name, disabled on public.profiles
for each row execute function public.provision_customer_referral_code_for_profile();

-- 7C. Backfill missing customer_referral_codes for eligible non-staff profiles
do $$
declare
  rec record;
  v_code text;
begin
  for rec in
    select
      p.id as profile_id,
      nullif(lower(trim(coalesce(p.email, ''))), '') as customer_email,
      left(
        coalesce(
          nullif(trim(coalesce(p.display_name, '')), ''),
          case
            when nullif(lower(trim(coalesce(p.email, ''))), '') is not null
            then split_part(lower(trim(p.email)), '@', 1)
            else null
          end,
          'OFFNOT Customer'
        ),
        120
      ) as customer_name
    from public.profiles p
    where coalesce(p.disabled, false) = false
      and lower(coalesce(p.email, '')) not like '%@offnotenergy.com'
      and lower(coalesce(p.email, '')) <> 'francisgabriel932@gmail.com'
      and not exists (
        select 1 from public.admin_users au
        where au.profile_id = p.id
           or (
             nullif(lower(trim(coalesce(p.email, ''))), '') is not null
             and lower(trim(au.email)) = lower(trim(p.email))
           )
      )
      and not exists (
        select 1 from public.customers c
        where c.profile_id = p.id
          and coalesce(c.is_staff_account, false) = true
      )
      and not exists (
        select 1 from public.customer_referral_codes crc
        where crc.customer_profile_id = p.id
           or (
             nullif(lower(trim(coalesce(p.email, ''))), '') is not null
             and lower(trim(crc.customer_email)) = lower(trim(p.email))
           )
      )
  loop
    v_code := public.generate_offnot_customer_referral_code();
    insert into public.customer_referral_codes (
      customer_profile_id,
      customer_email,
      customer_name,
      referral_code,
      is_active
    )
    values (
      rec.profile_id,
      rec.customer_email,
      rec.customer_name,
      v_code,
      true
    )
    on conflict do nothing;
  end loop;
end $$;

-- ============================================================================
-- 8. ATTRIBUTION IMMUTABILITY & SINGLE-VALID-ATTRIBUTION PROTECTION
-- ============================================================================
create or replace function public.guard_attribution_immutability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception 'Customer registration attribution logs are immutable and cannot be modified.';
end;
$$;

drop trigger if exists trg_reg_attr_immutable_update on public.customer_registration_attributions;
create trigger trg_reg_attr_immutable_update
before update or delete on public.customer_registration_attributions
for each row execute function public.guard_attribution_immutability();

do $$
begin
  if not exists (
    select customer_profile_id
    from public.customer_registration_attributions
    where customer_profile_id is not null
      and coalesce(activation_status, 'ACTIVATED') <> 'DUPLICATE_ATTEMPT'
    group by customer_profile_id
    having count(*) > 1
  ) then
    drop index if exists public.uidx_reg_attr_one_valid_per_customer;
    create unique index if not exists uidx_reg_attr_one_valid_per_customer
      on public.customer_registration_attributions (customer_profile_id)
      where customer_profile_id is not null and coalesce(activation_status, 'ACTIVATED') <> 'DUPLICATE_ATTEMPT';
  else
    raise notice 'Legacy duplicate customer_profile_id rows detected; skipping unique index while enforcing trigger on new inserts.';
  end if;
end $$;

create or replace function public.guard_single_valid_customer_attribution()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.customer_profile_id is not null and coalesce(new.activation_status, 'ACTIVATED') <> 'DUPLICATE_ATTEMPT' then
    if exists (
      select 1 from public.customer_registration_attributions a
      where a.customer_profile_id = new.customer_profile_id
        and coalesce(a.activation_status, 'ACTIVATED') <> 'DUPLICATE_ATTEMPT'
    ) then
      raise exception 'Customer % already has an immutable registration attribution record.', new.customer_profile_id;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reg_attr_single_valid_insert on public.customer_registration_attributions;
create trigger trg_reg_attr_single_valid_insert
before insert on public.customer_registration_attributions
for each row execute function public.guard_single_valid_customer_attribution();

-- ============================================================================
-- 9. INITIALIZE INSTALMENT PRICING CONFIG ONLY WHEN NULL (PRESERVES CUSTOM RATES)
-- ============================================================================
do $$
declare
  v_cfg jsonb;
  v_allowed integer[];
  v_default_monthly jsonb := '{}'::jsonb;
  v_default_weekly jsonb := '{}'::jsonb;
  v_m integer;
  v_w integer;
begin
  select instalment_pricing_config, allowed_durations
  into v_cfg, v_allowed
  from public.store_settings
  where id = 'storeConfig';

  if found and v_cfg is null then
    for v_m in 1..12 loop
      v_default_monthly := v_default_monthly || jsonb_build_object(
        v_m::text,
        jsonb_build_object(
          'percent', 0,
          'active', (v_m = any(coalesce(v_allowed, array[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]::integer[])))
        )
      );
    end loop;

    for v_w in 1..52 loop
      v_default_weekly := v_default_weekly || jsonb_build_object(
        v_w::text,
        jsonb_build_object('percent', 0, 'active', false)
      );
    end loop;

    update public.store_settings
    set
      instalment_pricing_config = jsonb_build_object(
        'maxApprovedMonths', 12,
        'monthlyRates', v_default_monthly,
        'weeklyRates', v_default_weekly
      ),
      updated_at = now()
    where id = 'storeConfig'
      and instalment_pricing_config is null;
  end if;
end $$;

-- ============================================================================
-- 10. REALTIME PUBLICATION & POSTGREST SCHEMA RELOAD
-- ============================================================================
do $$
declare
  tbl text;
  rt_tables text[] := array[
    'products',
    'inventory',
    'solar_packages',
    'store_settings',
    'banners',
    'featured_sections',
    'flash_sales',
    'reviews',
    'product_categories',
    'orders',
    'instalment_plans',
    'payment_transactions',
    'admin_users',
    'profiles',
    'refund_requests',
    'notifications',
    'inquiries',
    'staff_referral_codes',
    'customer_referral_codes',
    'product_change_requests',
    'customer_registration_attributions'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array rt_tables loop
      if exists (
        select 1 from information_schema.tables
        where table_schema = 'public' and table_name = tbl
      ) then
        if not exists (
          select 1 from pg_publication_tables
          where pubname = 'supabase_realtime'
            and schemaname = 'public'
            and tablename = tbl
        ) then
          execute format('alter publication supabase_realtime add table public.%I', tbl);
        end if;
      end if;
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
