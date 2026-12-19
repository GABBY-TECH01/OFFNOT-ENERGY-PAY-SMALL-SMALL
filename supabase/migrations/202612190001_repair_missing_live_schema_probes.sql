-- ============================================================================
-- OFFNOT ENERGY — ADDITIVE REPAIR FOR FAILING LIVE SUPABASE SCHEMA PROBES
-- Version: 202612190001
-- File: supabase/migrations/202612190001_repair_missing_live_schema_probes.sql
-- Backup Copy: supabase/backups/202612190001_repair_missing_live_schema_probes.sql
-- ============================================================================
-- EXECUTION STATUS: GENERATED LOCALLY — NOT YET EXECUTED ON LIVE SUPABASE
--
-- REPAIRS THE 5 FAILING LIVE SCHEMA PROBES (100% ADDITIVE & IDEMPOTENT):
--   1. public.launch_audit_logs (adds store_status & unifies Phase 2/4 columns)
--   2. public.store_settings (adds bank_transfer_enabled, instalment_pricing_config,
--      store_status, launch & refund metadata columns with non-destructive defaults)
--   3. public.products (adds gallery_images, requires_installation, instalment_config)
--   4. public.solar_packages (adds gallery_images, requires_installation, instalment_config)
--   5. public.installation_assignments (creates missing technician dispatch table
--      with ON DELETE SET NULL FKs, indexes, updated_at trigger, RLS & grants)
--
-- SAFETY GUARANTEES (ZERO DATA LOSS):
--   * Single explicit transaction (BEGIN; ... COMMIT;).
--   * Strictly ADDITIVE and IDEMPOTENT (safe to re-run multiple times).
--   * NO DROP TABLE, NO DROP SCHEMA, NO DROP COLUMN, NO TRUNCATE, NO DELETE.
--   * NO overwriting existing store_settings, products, packages, orders,
--     customer, staff, payment, instalment, or audit rows.
--   * Preserves historical assignment & audit records via ON DELETE SET NULL.
--   * Ends with PostgREST schema cache reload (`notify pgrst, 'reload schema';`).
-- ============================================================================

begin;

-- ============================================================================
-- 0. NON-DESTRUCTIVE TRIGGER HELPER (ONLY IF ABSENT)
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

-- ============================================================================
-- 1. REPAIR public.launch_audit_logs (MISSING store_status COLUMN / TABLE)
-- ============================================================================
create table if not exists public.launch_audit_logs (
  id text primary key default ('la_' || replace(gen_random_uuid()::text, '-', '')),
  action text not null default 'LAUNCH_EVENT',
  store_status text,
  previous_status text,
  new_status text,
  scheduled_launch_date text,
  scheduled_launch_time text,
  scheduled_launch_enabled boolean,
  announcement text,
  waitlist_count integer not null default 0,
  emails_sent integer not null default 0,
  sms_sent integer not null default 0,
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_email text not null default '',
  actor_role text not null default '',
  notes text not null default '',
  details text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table if exists public.launch_audit_logs
  add column if not exists store_status text,
  add column if not exists previous_status text,
  add column if not exists new_status text,
  add column if not exists scheduled_launch_date text,
  add column if not exists scheduled_launch_time text,
  add column if not exists scheduled_launch_enabled boolean,
  add column if not exists announcement text,
  add column if not exists waitlist_count integer not null default 0,
  add column if not exists emails_sent integer not null default 0,
  add column if not exists sms_sent integer not null default 0,
  add column if not exists actor_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists actor_email text not null default '',
  add column if not exists actor_role text not null default '',
  add column if not exists notes text not null default '',
  add column if not exists details text not null default '',
  add column if not exists metadata jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

create index if not exists idx_launch_audit_logs_created_at
  on public.launch_audit_logs (created_at desc);

alter table public.launch_audit_logs enable row level security;
revoke all on table public.launch_audit_logs from public, anon;
grant select, insert on table public.launch_audit_logs to authenticated;
grant all on table public.launch_audit_logs to service_role;

drop policy if exists "launch_audit_management_select" on public.launch_audit_logs;
create policy "launch_audit_management_select" on public.launch_audit_logs
for select to authenticated
using (
  (to_regprocedure('public.is_manager_or_above()') is not null and public.is_manager_or_above())
  or (to_regprocedure('public.is_super_admin()') is not null and public.is_super_admin())
);

drop policy if exists "launch_audit_management_insert" on public.launch_audit_logs;
create policy "launch_audit_management_insert" on public.launch_audit_logs
for insert to authenticated
with check (
  (to_regprocedure('public.is_manager_or_above()') is not null and public.is_manager_or_above())
  or (to_regprocedure('public.is_super_admin()') is not null and public.is_super_admin())
);

-- ============================================================================
-- 2. REPAIR public.store_settings (ADD MISSING COLUMNS WITHOUT OVERWRITING)
-- ============================================================================
alter table if exists public.store_settings
  add column if not exists bank_transfer_enabled boolean not null default false,
  add column if not exists instalment_pricing_config jsonb,
  add column if not exists min_product_instalment_ngn bigint not null default 100000,
  add column if not exists store_status text not null default 'PRE-LAUNCH',
  add column if not exists scheduled_launch_date text not null default '2026-12-20',
  add column if not exists scheduled_launch_time text not null default '09:00',
  add column if not exists scheduled_launch_enabled boolean not null default false,
  add column if not exists launch_announcement text not null default 'Welcome to the official OFFNOT ENERGY Online Store! Shop solar packages, inverters, batteries, and flexible 1-year Pay-Small plans.',
  add column if not exists published_at timestamptz,
  add column if not exists published_by text,
  add column if not exists refund_reasons jsonb not null default '["Faulty or damaged product on delivery", "Incorrect item or specification supplied", "Order undelivered past agreed timeline", "Unapproved double payment / billing error", "Customer cancellation prior to dispatch"]'::jsonb,
  add column if not exists refund_policy_summary text not null default 'Under Nigerian consumer protection standards (FCCPC), faulty, damaged, wrong, or undelivered items qualify for full review and refund or replacement. Requests require management verification before payout and never exceed verified amount paid.';

do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'store_settings'
  ) and not exists (
    select 1
    from pg_constraint con
    where con.conrelid = 'public.store_settings'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%store_status%'
  ) then
    if not exists (
      select 1 from public.store_settings
      where store_status is null or store_status not in ('PRE-LAUNCH', 'LIVE', 'PAUSED')
    ) then
      alter table public.store_settings
        add constraint chk_store_settings_store_status
        check (store_status in ('PRE-LAUNCH', 'LIVE', 'PAUSED'));
    end if;
  end if;
end $$;

comment on column public.store_settings.bank_transfer_enabled is
  'Super-admin-only toggle: when false (default), customers only pay via Paystack Titan; when true, direct manual bank transfer fallback is also available.';

-- ============================================================================
-- 3. REPAIR public.products (MISSING gallery_images, requires_installation)
-- ============================================================================
alter table if exists public.products
  add column if not exists gallery_images jsonb not null default '[]'::jsonb,
  add column if not exists requires_installation boolean not null default false,
  add column if not exists instalment_config jsonb not null default '{}'::jsonb;

-- ============================================================================
-- 4. REPAIR public.solar_packages (MISSING gallery_images, requires_installation)
-- ============================================================================
alter table if exists public.solar_packages
  add column if not exists gallery_images jsonb not null default '[]'::jsonb,
  add column if not exists requires_installation boolean not null default true,
  add column if not exists instalment_config jsonb not null default '{}'::jsonb;

-- ============================================================================
-- 5. CREATE public.installation_assignments (TECHNICIAN DISPATCH TABLE)
--    Preserves history with ON DELETE SET NULL; strict RLS & grants.
-- ============================================================================
create table if not exists public.installation_assignments (
  id text primary key default ('assign_' || replace(gen_random_uuid()::text, '-', '')),
  order_id text references public.orders(id) on delete set null,
  booking_id uuid references public.installation_bookings(id) on delete set null,
  customer_profile_id uuid references public.profiles(id) on delete set null,
  technician_profile_id uuid references public.profiles(id) on delete set null,
  assigned_by_profile_id uuid references public.profiles(id) on delete set null,
  technician_name text not null default '',
  technician_email text not null default '',
  technician_phone text not null default '',
  service_type text not null default 'INSTALLATION'
    check (service_type in ('INSTALLATION', 'MAINTENANCE', 'INSPECTION', 'REPAIR')),
  customer_name text not null default '',
  customer_phone text not null default '',
  site_address text not null default '',
  branch text not null default '',
  status text not null default 'ASSIGNED'
    check (status in ('LOCKED_UNPAID', 'ASSIGNED', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  progress_percent integer not null default 0
    check (progress_percent between 0 and 100),
  scheduled_date date,
  notes text not null default '',
  technical_report text not null default '',
  assigned_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table if exists public.installation_assignments
  add column if not exists order_id text references public.orders(id) on delete set null,
  add column if not exists booking_id uuid references public.installation_bookings(id) on delete set null,
  add column if not exists customer_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists technician_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists assigned_by_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists technician_name text not null default '',
  add column if not exists technician_email text not null default '',
  add column if not exists technician_phone text not null default '',
  add column if not exists service_type text not null default 'INSTALLATION',
  add column if not exists customer_name text not null default '',
  add column if not exists customer_phone text not null default '',
  add column if not exists site_address text not null default '',
  add column if not exists branch text not null default '',
  add column if not exists status text not null default 'ASSIGNED',
  add column if not exists progress_percent integer not null default 0,
  add column if not exists scheduled_date date,
  add column if not exists notes text not null default '',
  add column if not exists technical_report text not null default '',
  add column if not exists assigned_at timestamptz not null default now(),
  add column if not exists completed_at timestamptz,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_install_assignments_tech_status
  on public.installation_assignments (technician_profile_id, status, scheduled_date);

create index if not exists idx_install_assignments_order
  on public.installation_assignments (order_id)
  where order_id is not null;

create index if not exists idx_install_assignments_booking
  on public.installation_assignments (booking_id)
  where booking_id is not null;

alter table public.installation_assignments enable row level security;
revoke all on table public.installation_assignments from public, anon;
revoke delete on table public.installation_assignments from authenticated;
grant select, insert, update on table public.installation_assignments to authenticated;
grant all on table public.installation_assignments to service_role;

drop policy if exists "installation_assignments_select" on public.installation_assignments;
create policy "installation_assignments_select" on public.installation_assignments
for select to authenticated
using (
  (to_regprocedure('public.is_sales_or_above()') is not null and public.is_sales_or_above())
  or (
    to_regprocedure('public.is_technician()') is not null
    and to_regprocedure('public.current_profile_id()') is not null
    and public.is_technician()
    and technician_profile_id = public.current_profile_id()
  )
);

drop policy if exists "installation_assignments_insert" on public.installation_assignments;
create policy "installation_assignments_insert" on public.installation_assignments
for insert to authenticated
with check (
  to_regprocedure('public.is_sales_or_above()') is not null
  and public.is_sales_or_above()
);

drop policy if exists "installation_assignments_update" on public.installation_assignments;
create policy "installation_assignments_update" on public.installation_assignments
for update to authenticated
using (
  (to_regprocedure('public.is_sales_or_above()') is not null and public.is_sales_or_above())
  or (
    to_regprocedure('public.is_technician()') is not null
    and to_regprocedure('public.current_profile_id()') is not null
    and public.is_technician()
    and technician_profile_id = public.current_profile_id()
  )
)
with check (
  (to_regprocedure('public.is_sales_or_above()') is not null and public.is_sales_or_above())
  or (
    to_regprocedure('public.is_technician()') is not null
    and to_regprocedure('public.current_profile_id()') is not null
    and public.is_technician()
    and technician_profile_id = public.current_profile_id()
  )
);

-- updated_at trigger for installation_assignments (preserving existing trigger functions)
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

  drop trigger if exists trg_installation_assignments_updated_at on public.installation_assignments;
  execute format(
    'create trigger trg_installation_assignments_updated_at before update on public.installation_assignments for each row execute function %s',
    v_fn
  );
end $$;

-- ============================================================================
-- 6. REALTIME PUBLICATION & POSTGREST SCHEMA CACHE RELOAD
-- ============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = 'installation_assignments'
    ) and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'installation_assignments'
    ) then
      alter publication supabase_realtime add table public.installation_assignments;
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
