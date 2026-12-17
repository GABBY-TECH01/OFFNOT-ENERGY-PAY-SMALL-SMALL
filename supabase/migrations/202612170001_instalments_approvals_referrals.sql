-- ============================================================================
-- OFFNOT ENERGY — Additive & Idempotent Production Schema Migration:
--   1. Prerequisite Columns & pricing_rate_audit_logs Schema Reconciliation
--   2. Parent Referral & Approval Tables (ON DELETE SET NULL History Preservation)
--   3. Indexes, RLS Policies, Grants & Triggers on Referral/Approval Tables
--   4. Unambiguous Referral Code Generator Functions (Created After Tables)
--   5. Staff & Customer Referral Backfills + Auto-Provisioning Customer Trigger
--   6. Unified Referral & Attribution Columns + Column Protection Triggers
--   7. Dynamic Product & Inventory RLS Hardening (Management-Only Writes)
--   8. Monthly (1–12) & Weekly (1–52) Instalment Validation + 0% Config Init
--   9. Realtime Publication, Schema Cache Reload & Transaction Commit
-- ============================================================================
-- SAFETY GUARANTEE:
--   * Wrapped in a single explicit transaction (BEGIN; ... COMMIT;) without
--     broad EXCEPTION WHEN OTHERS swallowers.
--   * Strictly additive and idempotent (safe to re-run).
--   * Preserves ALL existing tables, customers, staff accounts, products,
--     packages, prices, images, orders, payments, waitlist records, attribution
--     history, and existing store_settings configurations untouched.
--   * Does NOT invent unapproved instalment fees or force weekly plans active.
-- ============================================================================

begin;

-- ============================================================================
-- 1. PREREQUISITE ADDITIVE COLUMNS & PRICING AUDIT LOG RECONCILIATION
-- ============================================================================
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

-- Canonical pricing_rate_audit_logs table (matches 202612100001/202612110001, server.ts & StoreContext.tsx)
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

-- Reconcile cleanly if an earlier draft created changed_by_* columns
alter table public.pricing_rate_audit_logs
  add column if not exists actor_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists actor_email text,
  add column if not exists actor_role text;

alter table public.pricing_rate_audit_logs
  alter column previous_config drop not null;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'pricing_rate_audit_logs'
      and column_name = 'changed_by_uid'
  ) then
    execute '
      update public.pricing_rate_audit_logs
      set
        actor_profile_id = coalesce(actor_profile_id, changed_by_uid),
        actor_email = coalesce(nullif(actor_email, ''''), changed_by_email, ''admin''),
        actor_role = coalesce(nullif(actor_role, ''''), changed_by_role, ''super_admin'')
      where actor_email is null or actor_role is null
    ';
  end if;
end $$;

create index if not exists idx_pricing_rate_audit_created
  on public.pricing_rate_audit_logs (created_at desc);

alter table public.pricing_rate_audit_logs enable row level security;
revoke all on table public.pricing_rate_audit_logs from public, anon;
grant select, insert on table public.pricing_rate_audit_logs to authenticated;
grant all on table public.pricing_rate_audit_logs to service_role;

drop policy if exists "pricing_rate_audit_mgmt_select" on public.pricing_rate_audit_logs;
drop policy if exists "pricing_audit_staff_select" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_select" on public.pricing_rate_audit_logs
for select to authenticated
using (public.is_manager_or_above() or public.is_super_admin());

drop policy if exists "pricing_audit_staff_insert" on public.pricing_rate_audit_logs;
create policy "pricing_audit_staff_insert" on public.pricing_rate_audit_logs
for insert to authenticated
with check (public.is_manager_or_above() or public.is_super_admin());

-- ============================================================================
-- 2. CREATE PARENT REFERRAL & APPROVAL TABLES FIRST (PRESERVING HISTORY)
-- ============================================================================

-- 2A. Unique Permanent Staff Referral Codes Table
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

-- 2B. Unique Permanent Customer Referral Codes Table
--     Uses nullable customer_profile_id + ON DELETE SET NULL to preserve historical codes & attributions.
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

alter table public.customer_referral_codes
  alter column customer_profile_id drop not null,
  alter column customer_email drop not null;

-- Idempotently convert any prior ON DELETE CASCADE FK on customer_referral_codes.customer_profile_id -> ON DELETE SET NULL
do $$
declare
  v_fk record;
begin
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_referral_codes'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
  loop
    if v_fk.confdeltype <> 'n' then
      execute format('alter table public.customer_referral_codes drop constraint %I', v_fk.conname);
    end if;
  end loop;

  if not exists (
    select 1
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_referral_codes'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
      and con.confdeltype = 'n'
  ) then
    alter table public.customer_referral_codes
      add constraint fk_customer_referral_codes_profile
      foreign key (customer_profile_id) references public.profiles(id) on delete set null;
  end if;
end $$;

-- 2C. Sales Rep Product & Price Change Approval Requests Table
--     Uses nullable product_id + ON DELETE SET NULL to preserve historical approval audit logs & snapshots.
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

alter table public.product_change_requests
  alter column product_id drop not null;

-- Idempotently convert any prior ON DELETE CASCADE FK on product_change_requests.product_id -> ON DELETE SET NULL
do $$
declare
  v_fk record;
begin
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.product_change_requests'::regclass
      and con.contype = 'f'
      and att.attname = 'product_id'
  loop
    if v_fk.confdeltype <> 'n' then
      execute format('alter table public.product_change_requests drop constraint %I', v_fk.conname);
    end if;
  end loop;

  if not exists (
    select 1
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.product_change_requests'::regclass
      and con.contype = 'f'
      and att.attname = 'product_id'
      and con.confdeltype = 'n'
  ) then
    alter table public.product_change_requests
      add constraint fk_product_change_requests_product
      foreign key (product_id) references public.products(id) on delete set null;
  end if;
end $$;

-- 2D. Preserve historical customer_registration_attributions even if a profile is later deleted
do $$
declare
  v_fk record;
begin
  for v_fk in
    select con.conname, con.confdeltype
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_registration_attributions'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
  loop
    if v_fk.confdeltype <> 'n' then
      execute format('alter table public.customer_registration_attributions drop constraint %I', v_fk.conname);
    end if;
  end loop;

  if not exists (
    select 1
    from pg_constraint con
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = any(con.conkey)
    where con.conrelid = 'public.customer_registration_attributions'::regclass
      and con.contype = 'f'
      and att.attname = 'customer_profile_id'
      and con.confdeltype = 'n'
  ) then
    alter table public.customer_registration_attributions
      add constraint fk_reg_attr_customer_profile
      foreign key (customer_profile_id) references public.profiles(id) on delete set null;
  end if;
end $$;

-- ============================================================================
-- 3. INDEXES, RLS POLICIES, GRANTS & UPDATED_AT TRIGGERS FOR NEW TABLES
-- ============================================================================

-- Staff Referral Codes indexes, RLS & trigger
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
  (staff_profile_id is not null and staff_profile_id = public.current_profile_id())
  or lower(staff_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  or public.is_manager_or_above()
);

drop trigger if exists trg_staff_referral_codes_updated_at on public.staff_referral_codes;
do $$
begin
  if exists (select 1 from pg_proc where proname = 'touch_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_staff_referral_codes_updated_at
    before update on public.staff_referral_codes
    for each row execute function public.touch_updated_at();
  elsif exists (select 1 from pg_proc where proname = 'set_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_staff_referral_codes_updated_at
    before update on public.staff_referral_codes
    for each row execute function public.set_updated_at();
  end if;
end $$;

-- Customer Referral Codes indexes, RLS & trigger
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
  (customer_profile_id is not null and customer_profile_id = public.current_profile_id())
  or (
    customer_email is not null
    and btrim(customer_email) <> ''
    and lower(customer_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  )
  or public.is_manager_or_above()
);

drop trigger if exists trg_customer_referral_codes_updated_at on public.customer_referral_codes;
do $$
begin
  if exists (select 1 from pg_proc where proname = 'touch_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_customer_referral_codes_updated_at
    before update on public.customer_referral_codes
    for each row execute function public.touch_updated_at();
  elsif exists (select 1 from pg_proc where proname = 'set_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_customer_referral_codes_updated_at
    before update on public.customer_referral_codes
    for each row execute function public.set_updated_at();
  end if;
end $$;

-- Product Change Requests indexes, RLS & trigger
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
  public.is_manager_or_above()
  or (
    public.is_sales_or_above()
    and (
      requested_by_profile_id = public.current_profile_id()
      or lower(requested_by_email) = lower(coalesce(auth.jwt() ->> 'email', ''))
    )
  )
);

drop policy if exists "pcr_sales_insert_pending" on public.product_change_requests;
create policy "pcr_sales_insert_pending" on public.product_change_requests
for insert to authenticated
with check (
  public.is_sales_or_above()
  and (
    requested_by_profile_id is null
    or requested_by_profile_id = public.current_profile_id()
  )
  and status = 'PENDING'
  and length(trim(reason)) >= 3
);

drop trigger if exists trg_product_change_requests_updated_at on public.product_change_requests;
do $$
begin
  if exists (select 1 from pg_proc where proname = 'touch_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_product_change_requests_updated_at
    before update on public.product_change_requests
    for each row execute function public.touch_updated_at();
  elsif exists (select 1 from pg_proc where proname = 'set_updated_at' and pronamespace = 'public'::regnamespace) then
    create trigger trg_product_change_requests_updated_at
    before update on public.product_change_requests
    for each row execute function public.set_updated_at();
  end if;
end $$;

-- ============================================================================
-- 4. REFERRAL CODE GENERATOR FUNCTIONS (CREATED AFTER TABLES EXIST)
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
-- 5. IDEMPOTENT STAFF & CUSTOMER REFERRAL BACKFILLS + AUTO-PROVISION TRIGGER
-- ============================================================================

-- 5A. Staff Referral Code Backfill (preserves all existing staff roles & codes)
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

-- 5B. Automatic Customer Referral Code Provisioning Trigger on public.profiles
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

  -- Exclude official staff & Super Admin accounts strictly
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

  -- Preserve existing referral code if already provisioned; sync email/name only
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

-- 5C. Idempotent Backfill for ALL Eligible Existing Customers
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
-- 6. UNIFIED REFERRAL & ATTRIBUTION COLUMNS + SENSITIVE COLUMN GUARDS
-- ============================================================================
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

alter table public.customer_registration_attributions
  add column if not exists referral_code_used text,
  add column if not exists referral_code_id text references public.staff_referral_codes(id) on delete set null,
  add column if not exists customer_referral_code_id text references public.customer_referral_codes(id) on delete set null,
  add column if not exists referral_owner_type text check (referral_owner_type in ('staff', 'customer')),
  add column if not exists referrer_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists waitlist_status text,
  add column if not exists account_status text;

-- Update registration_source CHECK constraints safely to support CUSTOMER_REFERRAL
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

create index if not exists idx_reg_attr_referral_code_id
  on public.customer_registration_attributions (referral_code_id, created_at desc);

create index if not exists idx_reg_attr_referrer_profile_id
  on public.customer_registration_attributions (referrer_profile_id, created_at desc)
  where referrer_profile_id is not null;

create index if not exists idx_reg_attr_upper_referral_code
  on public.customer_registration_attributions (upper(referral_code_used), created_at desc)
  where referral_code_used is not null;

create index if not exists idx_reg_attr_customer_profile_id
  on public.customer_registration_attributions (customer_profile_id, created_at desc);

-- Re-verify and explicitly attach sensitive column protection triggers on profiles & customers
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

  new.id := old.id;
  new.auth_user_id := old.auth_user_id;
  new.firebase_uid := old.firebase_uid;
  new.registered_by_staff_id := old.registered_by_staff_id;
  new.registration_source := old.registration_source;
  new.registered_branch := old.registered_branch;
  new.phone_verified := old.phone_verified;
  new.referral_code_used := old.referral_code_used;
  new.referral_code_id := old.referral_code_id;
  new.customer_referral_code_id := old.customer_referral_code_id;
  new.referral_owner_type := old.referral_owner_type;
  new.referrer_profile_id := old.referrer_profile_id;

  if not public.is_super_admin() then
    new.disabled := old.disabled;
    new.suspended_at := old.suspended_at;
    new.suspended_reason := old.suspended_reason;
  end if;

  if not public.is_super_admin() and not public.is_manager_or_above() then
    new.waitlist_status := old.waitlist_status;
    new.waitlist_joined_at := old.waitlist_joined_at;
    new.launch_notified_at := old.launch_notified_at;
    new.launch_sms_status := old.launch_sms_status;
    new.launch_email_status := old.launch_email_status;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_profile_columns on public.profiles;
create trigger trg_guard_profile_columns
before update on public.profiles
for each row execute function public.guard_profile_sensitive_columns();

create or replace function public.guard_customer_sensitive_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' then
    return new;
  end if;

  new.id := old.id;
  new.profile_id := old.profile_id;
  new.firebase_uid := old.firebase_uid;
  new.total_orders := old.total_orders;
  new.total_spent_ngn := old.total_spent_ngn;
  new.registered_by_staff_id := old.registered_by_staff_id;
  new.registration_source := old.registration_source;
  new.registered_branch := old.registered_branch;
  new.referral_code_used := old.referral_code_used;
  new.referral_code_id := old.referral_code_id;
  new.customer_referral_code_id := old.customer_referral_code_id;
  new.referral_owner_type := old.referral_owner_type;
  new.referrer_profile_id := old.referrer_profile_id;

  if not public.is_super_admin() and not public.is_manager_or_above() then
    new.is_staff_account := old.is_staff_account;
    new.staff_classified_at := old.staff_classified_at;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_customer_columns on public.customers;
create trigger trg_guard_customer_columns
before update on public.customers
for each row execute function public.guard_customer_sensitive_columns();

-- Enforce one non-duplicate attribution per registered customer profile safely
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
    raise notice 'Legacy multi-row customer_profile_id detected; skipping uidx_reg_attr_one_valid_per_customer while enforcing trigger on new inserts.';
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
      select 1
      from public.customer_registration_attributions a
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
-- 7. HARDEN PRODUCT & INVENTORY MUTATION RLS (MANAGEMENT APPROVES ONLY)
--    Dynamically drops ALL existing non-SELECT policies on products & inventory
--    so no legacy permissive write policies remain to bypass approval control.
-- ============================================================================
do $$
declare
  v_pol record;
begin
  for v_pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('products', 'inventory')
      and upper(coalesce(cmd, '')) <> 'SELECT'
  loop
    execute format('drop policy if exists %I on %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  end loop;
end $$;

create policy "products_manager_insert" on public.products
for insert to authenticated
with check (public.is_manager_or_above());

create policy "products_manager_update" on public.products
for update to authenticated
using (public.is_manager_or_above())
with check (public.is_manager_or_above());

create policy "products_manager_delete" on public.products
for delete to authenticated
using (public.is_manager_or_above());

create policy "inventory_manager_insert" on public.inventory
for insert to authenticated
with check (public.is_manager_or_above());

create policy "inventory_manager_update" on public.inventory
for update to authenticated
using (public.is_manager_or_above())
with check (public.is_manager_or_above());

create policy "inventory_manager_delete" on public.inventory
for delete to authenticated
using (public.is_manager_or_above());

-- ============================================================================
-- 8. ALIGN MONTHLY (1–12) & WEEKLY (1–52) INSTALMENT VALIDATION & 0% INIT
-- ============================================================================
create or replace function public.enforce_new_order_instalment_rules()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_freq text;
  v_count integer;
begin
  if coalesce(new.is_legacy_migrated, false) = false then
    if new.duration_months < 1 or new.duration_months > 12 then
      raise exception 'Instalment duration cannot exceed 12 months / 1 year (received % months).', new.duration_months;
    end if;

    v_freq := lower(coalesce(new.payment_frequency, ''));
    v_count := coalesce(new.duration_count, 1);

    if tg_table_name = 'orders' then
      if v_freq not in ('full', 'monthly', 'weekly') then
        raise exception 'Unsupported payment frequency %.', new.payment_frequency;
      end if;

      if v_freq = 'full' and (v_count <> 1 or new.duration_months <> 1) then
        raise exception 'Full payment orders must use 1 payment period (received duration_count=%, duration_months=%).', v_count, new.duration_months;
      end if;

      if v_freq = 'monthly' and (v_count < 1 or v_count > 12 or v_count <> new.duration_months) then
        raise exception 'Monthly instalment plans must have duration_count matching duration_months between 1 and 12 (received duration_count=%, duration_months=%).', v_count, new.duration_months;
      end if;

      if v_freq = 'weekly' and (v_count < 1 or v_count > 52) then
        raise exception 'Weekly instalment duration must be between 1 and 52 weeks (received %).', v_count;
      end if;
    elsif tg_table_name = 'instalment_plans' then
      if v_freq not in ('monthly', 'weekly') then
        raise exception 'Instalment plans must use monthly or weekly frequency (received %).', new.payment_frequency;
      end if;

      if v_freq = 'monthly' and (v_count < 1 or v_count > 12 or v_count <> new.duration_months) then
        raise exception 'Monthly instalment plans must have duration_count matching duration_months between 1 and 12 (received duration_count=%, duration_months=%).', v_count, new.duration_months;
      end if;

      if v_freq = 'weekly' and (v_count < 1 or v_count > 52) then
        raise exception 'Weekly instalment plans must be between 1 and 52 weeks (received %).', v_count;
      end if;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_orders_max_4_months on public.orders;
drop trigger if exists trg_orders_instalment_rules on public.orders;
create trigger trg_orders_instalment_rules
before insert or update on public.orders
for each row execute function public.enforce_new_order_instalment_rules();

drop trigger if exists trg_plans_max_4_months on public.instalment_plans;
drop trigger if exists trg_plans_instalment_rules on public.instalment_plans;
create trigger trg_plans_instalment_rules
before insert or update on public.instalment_plans
for each row execute function public.enforce_new_order_instalment_rules();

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
  and duration_months between 1 and 12
  and (
    (payment_frequency = 'full' and duration_count = 1 and duration_months = 1)
    or (payment_frequency = 'monthly' and duration_count between 1 and 12 and duration_count = duration_months)
    or (payment_frequency = 'weekly' and duration_count between 1 and 52)
  )
);

drop policy if exists "instalment_plans_owner_insert" on public.instalment_plans;
create policy "instalment_plans_owner_insert" on public.instalment_plans
for insert to authenticated
with check (
  user_id = public.current_profile_id()
  and amount_paid_ngn = 0
  and duration_months between 1 and 12
  and (
    (payment_frequency = 'monthly' and duration_count between 1 and 12 and duration_count = duration_months)
    or (payment_frequency = 'weekly' and duration_count between 1 and 52)
  )
);

-- Non-destructively initialize store_settings.instalment_pricing_config ONLY when NULL.
-- Preserves ALL existing customized store_settings, allowed_durations, 0% defaults,
-- min_product_instalment_ngn, grace_period_days, and weekly active states untouched.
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
        jsonb_build_object(
          'percent', 0,
          'active', false
        )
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
-- 9. REALTIME PUBLICATION, POSTGREST SCHEMA RELOAD & COMMIT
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
