-- ============================================================================
-- OFFNOT ENERGY — Additive Checkout Idempotency, Schema Cache & Pricing Migration
-- Idempotent, non-destructive migration preserving all existing customer, product,
-- package, order, instalment, and payment records.
-- ============================================================================

-- 1. Ensure store_settings carries duration-based pricing config + min threshold
alter table if exists public.store_settings
  add column if not exists instalment_pricing_config jsonb,
  add column if not exists min_product_instalment_ngn integer not null default 100000;

alter table if exists public.store_settings
  alter column default_initial_deposit_percent set default 0,
  alter column monthly_markup_percent set default 0,
  alter column grace_period_days set default 0;

-- Backfill safe 0% pricing config if storeConfig exists and column is null
update public.store_settings
set instalment_pricing_config = jsonb_build_object(
  'maxApprovedMonths', 4,
  'monthlyRates', jsonb_build_object(
    '1', jsonb_build_object('percent', 0, 'active', true),
    '2', jsonb_build_object('percent', 0, 'active', true),
    '3', jsonb_build_object('percent', 0, 'active', true),
    '4', jsonb_build_object('percent', 0, 'active', true),
    '5', jsonb_build_object('percent', 0, 'active', false),
    '6', jsonb_build_object('percent', 0, 'active', false),
    '9', jsonb_build_object('percent', 0, 'active', false),
    '12', jsonb_build_object('percent', 0, 'active', false)
  ),
  'weeklyRates', jsonb_build_object(
    '2', jsonb_build_object('percent', 0, 'active', true),
    '4', jsonb_build_object('percent', 0, 'active', true),
    '8', jsonb_build_object('percent', 0, 'active', true),
    '12', jsonb_build_object('percent', 0, 'active', true),
    '16', jsonb_build_object('percent', 0, 'active', true),
    '24', jsonb_build_object('percent', 0, 'active', false),
    '36', jsonb_build_object('percent', 0, 'active', false),
    '52', jsonb_build_object('percent', 0, 'active', false)
  )
)
where id = 'storeConfig'
  and instalment_pricing_config is null;

-- 2. Ensure orders carries pricing snapshot + idempotency_key for replay-safe checkout
alter table if exists public.orders
  add column if not exists duration_count integer not null default 1,
  add column if not exists original_product_price_ngn bigint,
  add column if not exists approved_service_charge_percent numeric(6,2) not null default 0,
  add column if not exists service_charge_ngn bigint not null default 0,
  add column if not exists pricing_snapshot jsonb,
  add column if not exists idempotency_key text;

create unique index if not exists idx_orders_user_idempotency_key
  on public.orders (user_id, idempotency_key)
  where idempotency_key is not null;

-- 3. Ensure instalment_plans carries frequency & snapshot metadata
alter table if exists public.instalment_plans
  add column if not exists payment_frequency text not null default 'monthly',
  add column if not exists duration_count integer not null default 1,
  add column if not exists pricing_snapshot jsonb;

-- 4. Ensure pricing_rate_audit_logs exists with proper RLS
create table if not exists public.pricing_rate_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_profile_id uuid references public.profiles(id) on delete set null,
  actor_email text not null,
  actor_role text not null,
  previous_config jsonb,
  new_config jsonb not null,
  change_summary text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_pricing_rate_audit_created
  on public.pricing_rate_audit_logs (created_at desc);

alter table public.pricing_rate_audit_logs enable row level security;

drop policy if exists "pricing_audit_staff_select" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_select" on public.pricing_rate_audit_logs
for select to authenticated
using (public.is_manager_or_above() or public.is_super_admin());

drop policy if exists "pricing_audit_staff_insert" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_insert" on public.pricing_rate_audit_logs
for insert to authenticated
with check (public.is_manager_or_above() or public.is_super_admin());

-- 5. Force PostgREST to reload schema cache immediately
notify pgrst, 'reload schema';
