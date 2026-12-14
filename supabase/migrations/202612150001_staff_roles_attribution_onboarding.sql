-- ============================================================================
-- OFFNOT ENERGY — Additive Schema, Staff Roles (Technician & Ad-hoc Staff),
-- Onboarding Integrity, Phone Normalization, Attribution Ledger & Hardened RLS
-- Migration: 202612150001_staff_roles_attribution_onboarding.sql
-- SAFE & ADDITIVE: Zero DROP TABLE, Zero DROP COLUMN, Zero DELETE of customer/order data.
-- Non-destructive staff classification preserves all historical customer rows,
-- orders, payments, contacts, attributions, and foreign-key relationships.
-- ============================================================================

-- 1. Phone normalization helper in PostgreSQL (Nigeria +234 local 0xxx -> 234xxx, E.164 digits)
create or replace function public.normalize_phone_digits(p_raw text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_digits text;
begin
  v_digits := regexp_replace(coalesce(p_raw, ''), '[^0-9]', '', 'g');
  if v_digits = '' then
    return null;
  end if;
  if left(v_digits, 2) = '00' and length(v_digits) > 4 then
    v_digits := substr(v_digits, 3);
  end if;
  if length(v_digits) = 11 and left(v_digits, 1) = '0' then
    v_digits := '234' || substr(v_digits, 2);
  elsif length(v_digits) = 10 and left(v_digits, 1) in ('7', '8', '9') then
    v_digits := '234' || v_digits;
  end if;
  if length(v_digits) < 10 then
    return null;
  end if;
  return v_digits;
end;
$$;

-- 2. Extend profiles & customers safely for email-optional registration, onboarding state & attribution
alter table public.profiles
  alter column email drop not null;

alter table public.profiles
  add column if not exists firebase_uid text,
  add column if not exists waitlist_status text not null default 'ACTIVE',
  add column if not exists waitlist_joined_at timestamptz,
  add column if not exists launch_notified_at timestamptz,
  add column if not exists launch_sms_status text not null default '',
  add column if not exists launch_email_status text not null default '',
  add column if not exists phone_normalized text,
  add column if not exists profile_completed boolean not null default false,
  add column if not exists registration_source text not null default 'SELF_REGISTRATION',
  add column if not exists registered_by_staff_id uuid references public.profiles(id) on delete set null,
  add column if not exists registered_branch text not null default '',
  add column if not exists phone_verified boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_registration_source_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_registration_source_check
      check (registration_source in ('SELF_REGISTRATION', 'STAFF_ASSISTED', 'WAITLIST', 'LEGACY_MIGRATION'));
  end if;
end $$;

-- Convert full email unique index into partial unique index so email-optional rows never collide
drop index if exists public.idx_profiles_email_lower;
create unique index if not exists idx_profiles_email_lower
  on public.profiles (lower(email))
  where email is not null and btrim(email) <> '';

-- Backfill normalized phone cleanly (first record keeps normalized key if any historical collision exists)
with ranked_profiles as (
  select id,
         public.normalize_phone_digits(phone) as norm,
         row_number() over (partition by public.normalize_phone_digits(phone) order by created_at asc, id asc) as rn
  from public.profiles
  where public.normalize_phone_digits(phone) is not null
)
update public.profiles p
set phone_normalized = r.norm
from ranked_profiles r
where p.id = r.id
  and r.rn = 1
  and (p.phone_normalized is null or btrim(p.phone_normalized) = '');

create unique index if not exists idx_profiles_phone_normalized
  on public.profiles (phone_normalized)
  where phone_normalized is not null and btrim(phone_normalized) <> '';

-- Mark existing valid profiles & active staff profiles as profile_completed = true (preserves installer group check)
update public.profiles p
set profile_completed = true
where p.profile_completed = false
  and (
    (
      public.normalize_phone_digits(p.phone) is not null
      and (p.account_type <> 'installer' or p.installer_network_joined = true)
    )
    or exists (
      select 1 from public.admin_users a
      where (a.profile_id = p.id or (p.email is not null and lower(a.email) = lower(p.email)))
        and a.active = true
    )
    or lower(coalesce(p.email, '')) = 'francisgabriel932@gmail.com'
  );

alter table public.customers
  alter column email drop not null;

alter table public.customers
  add column if not exists firebase_uid text,
  add column if not exists phone_normalized text,
  add column if not exists registration_source text not null default 'SELF_REGISTRATION',
  add column if not exists registered_by_staff_id uuid references public.profiles(id) on delete set null,
  add column if not exists registered_branch text not null default '',
  add column if not exists notes text not null default '',
  add column if not exists is_staff_account boolean not null default false,
  add column if not exists staff_classified_at timestamptz;

drop index if exists public.idx_customers_email_lower;
create unique index if not exists idx_customers_email_lower
  on public.customers (lower(email))
  where email is not null and btrim(email) <> '';

with ranked_customers as (
  select id,
         public.normalize_phone_digits(phone) as norm,
         row_number() over (partition by public.normalize_phone_digits(phone) order by created_at asc, id asc) as rn
  from public.customers
  where public.normalize_phone_digits(phone) is not null
)
update public.customers c
set phone_normalized = r.norm
from ranked_customers r
where c.id = r.id
  and r.rn = 1
  and (c.phone_normalized is null or btrim(c.phone_normalized) = '');

create index if not exists idx_customers_phone_normalized
  on public.customers (phone_normalized)
  where phone_normalized is not null;

create index if not exists idx_customers_registered_by_staff
  on public.customers (registered_by_staff_id, created_at desc);

create index if not exists idx_customers_staff_classification
  on public.customers (is_staff_account, created_at desc);

-- Non-destructive backfill: classify existing staff accounts inside customers without deleting any records or order history
update public.customers c
set is_staff_account = true,
    staff_classified_at = coalesce(c.staff_classified_at, now()),
    updated_at = now()
where c.is_staff_account = false
  and (
    lower(coalesce(c.email, '')) like '%@offnotenergy.com'
    or lower(coalesce(c.email, '')) = 'francisgabriel932@gmail.com'
    or exists (
      select 1
      from public.admin_users a
      where a.active = true
        and (a.profile_id = c.profile_id or (c.email is not null and lower(a.email) = lower(c.email)))
    )
  );

-- Clean up only legacy synthetic @users.offnot.local placeholder values on profiles/customers (preserves real emails & phone numbers)
update public.profiles
set email = null
where lower(coalesce(email, '')) like '%@users.offnot.local';

update public.customers
set email = null
where lower(coalesce(email, '')) like '%@users.offnot.local';

-- 3. Extend admin_users & role_permissions to support technician and ad_hoc_staff + explicit customer-registration grant
do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.admin_users'::regclass
      and c.contype = 'c'
      and a.attname = 'role'
  loop
    execute format('alter table public.admin_users drop constraint %I', v_conname);
  end loop;

  alter table public.admin_users
    add constraint admin_users_role_check
    check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff', 'technician', 'ad_hoc_staff'));
end $$;

alter table public.admin_users
  add column if not exists can_register_customers boolean not null default false;

do $$
declare
  v_conname text;
begin
  for v_conname in
    select c.conname
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.conrelid = 'public.role_permissions'::regclass
      and c.contype = 'c'
      and a.attname = 'role'
  loop
    execute format('alter table public.role_permissions drop constraint %I', v_conname);
  end loop;

  alter table public.role_permissions
    add constraint role_permissions_role_check
    check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff', 'technician', 'ad_hoc_staff'));
end $$;

alter table public.role_permissions
  add column if not exists can_register_customers boolean not null default false,
  add column if not exists can_view_assigned_installations boolean not null default false,
  add column if not exists can_view_registration_reports boolean not null default false;

-- Seed default registration/report flags for management/sales roles only if not yet configured
update public.role_permissions
set can_register_customers = true,
    can_view_registration_reports = true
where role in ('super_admin', 'ceo', 'managing_director', 'manager')
  and (can_register_customers = false or can_view_registration_reports = false);

update public.role_permissions
set can_register_customers = true
where role in ('sales_rep', 'sales_staff')
  and can_register_customers = false;

-- Seed permissions for Technician and Ad-hoc Staff using ONLY actual role_permissions schema columns
insert into public.role_permissions (
  role,
  can_manage_products,
  can_manage_packages,
  can_approve_instalments,
  can_verify_payments,
  can_schedule_delivery,
  can_override_delivery_lock,
  can_manage_staff,
  can_edit_settings,
  can_register_customers,
  can_view_assigned_installations,
  can_view_registration_reports
) values
  ('technician', false, false, false, false, false, false, false, false, false, true, false),
  ('ad_hoc_staff', false, false, false, false, false, false, false, false, true, false, false)
on conflict (role) do nothing;

-- 4. Update staff identity & role helper functions safely (preserving CEO & Simon executive rules + 202612120002 branch helper)
create or replace function public.infer_offnot_staff_role(
  p_email text,
  p_display_name text default '',
  p_existing_role text default null
)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_local text := split_part(v_email, '@', 1);
  v_name text := lower(trim(coalesce(p_display_name, '')));
  v_existing text := lower(trim(coalesce(p_existing_role, '')));
begin
  if v_email = 'francisgabriel932@gmail.com' or v_existing = 'super_admin' then
    return 'super_admin';
  end if;

  if v_email like '%@offnotenergy.com' or v_existing in ('ceo', 'managing_director') then
    -- Preserve CEO & Simon (Managing Director) authority cleanly
    if v_local = 'ceo'
       or v_local like 'ceo.%'
       or v_local like 'ceo\_%' escape '\'
       or v_local like 'ceo-%'
       or v_local ~ '(^|[._-])ceo([._-]|$)'
       or v_name ~ '\bceo\b'
       or v_name like '%chief executive%' then
      return 'ceo';
    end if;

    if v_local like '%simon%'
       or v_name ~ '\bsimon\b'
       or v_local = 'md'
       or v_local like 'md.%'
       or v_local like 'md\_%' escape '\'
       or v_local like 'md-%'
       or v_local like '%managing%'
       or v_name like '%managing director%' then
      return 'managing_director';
    end if;
  end if;

  if v_existing in ('ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff', 'technician', 'ad_hoc_staff') then
    return v_existing;
  end if;

  if v_email like '%@offnotenergy.com' then
    if v_local like '%account%' or v_local like '%finance%' or v_local like '%audit%' or v_name like '%account%' then
      return 'accounts_staff';
    elsif v_local like '%manager%' or v_name ~ '\bmanager\b' then
      return 'manager';
    elsif v_local like 'tech%' or v_local like 'engineer%' or v_name like '%technician%' then
      return 'technician';
    elsif v_local like 'adhoc%' or v_local like 'ad-hoc%' or v_local like 'field%' or v_name like '%ad-hoc%' then
      return 'ad_hoc_staff';
    else
      return 'sales_rep';
    end if;
  end if;

  return null;
end;
$$;

create or replace function public.infer_offnot_staff_branch(
  p_email text,
  p_display_name text,
  p_role text,
  p_existing_branch text default null
)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_local text := split_part(v_email, '@', 1);
  v_name text := lower(trim(coalesce(p_display_name, '')));
  v_branch text := trim(coalesce(p_existing_branch, ''));
begin
  if p_role in ('super_admin', 'ceo', 'managing_director') then
    return 'Head Office';
  end if;
  if v_local like '%dalute%' or v_name like '%dalute%' then
    return 'OFFNOT ENERGY — DALUTE BRANCH';
  end if;
  if v_local like '%dugbe%' or v_name like '%dugbe%' then
    return 'OFFNOT ENERGY — DUGBE BRANCH';
  end if;
  if v_branch <> '' then
    return v_branch;
  end if;
  return 'Head Office';
end;
$$;

create or replace function public.is_core_operations_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_super_admin()
      or public.current_admin_role() in ('ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff');
$$;

create or replace function public.is_financial_or_management_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_super_admin()
      or public.current_admin_role() in ('ceo', 'managing_director', 'manager', 'accounts_staff');
$$;

create or replace function public.is_technician()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_admin_role() = 'technician';
$$;

create or replace function public.is_ad_hoc_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_admin_role() = 'ad_hoc_staff';
$$;

create or replace function public.can_staff_register_customers()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_super_admin()
      or exists (
        select 1
        from public.admin_users a
        join public.profiles p on p.id = a.profile_id
        left join public.role_permissions rp on rp.role = a.role
        where p.auth_user_id = auth.uid()
          and a.active = true
          and p.disabled = false
          and (
            coalesce(
              rp.can_register_customers,
              a.role in ('ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'ad_hoc_staff')
            ) = true
            or (a.role = 'technician' and coalesce(a.can_register_customers, false) = true)
          )
      );
$$;

create or replace function public.can_staff_view_registration_reports()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_super_admin()
      or exists (
        select 1
        from public.admin_users a
        join public.profiles p on p.id = a.profile_id
        left join public.role_permissions rp on rp.role = a.role
        where p.auth_user_id = auth.uid()
          and a.active = true
          and p.disabled = false
          and coalesce(
            rp.can_view_registration_reports,
            a.role in ('ceo', 'managing_director', 'manager')
          ) = true
      );
$$;

-- 5. Update handle_auth_user_upsert() so phone-only auth users NEVER receive fake emails,
--    unverified @offnotenergy.com signups NEVER self-escalate, pre-seeded admin_users rows link without
--    email index collisions, and customer history is ALWAYS preserved non-destructively.
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile_id uuid;
  v_admin_id uuid;
  v_email text;
  v_name text;
  v_phone text;
  v_phone_norm text;
  v_account_type text;
  v_staff_role text;
  v_staff_branch text;
  v_existing_admin_role text;
  v_existing_admin_branch text;
  v_is_staff boolean := false;
  v_store_status text := 'PRE-LAUNCH';
  v_reg_source text := 'SELF_REGISTRATION';
begin
  v_email := nullif(lower(trim(coalesce(new.email, ''))), '');
  if v_email like '%@users.offnot.local' then
    v_email := null;
  end if;

  v_phone := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'phone'), ''), nullif(trim(coalesce(new.phone, '')), ''), ''), 32);
  v_phone_norm := public.normalize_phone_digits(v_phone);
  v_name := left(coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    case when v_email is not null then split_part(v_email, '@', 1) else null end,
    case when v_phone_norm is not null then 'OFFNOT Customer' else 'OFFNOT User' end
  ), 120);
  v_account_type := case
    when (new.raw_user_meta_data ->> 'account_type') = 'installer' then 'installer'
    else 'end_user'
  end;

  select id into v_profile_id
  from public.profiles
  where auth_user_id = new.id
  limit 1;

  if v_profile_id is null and v_email is not null then
    select id into v_profile_id
    from public.profiles
    where lower(email) = v_email
    limit 1;
  end if;

  if v_profile_id is null and v_phone_norm is not null then
    select id into v_profile_id
    from public.profiles
    where phone_normalized = v_phone_norm
    limit 1;
  end if;

  if v_email is not null then
    select id, role, branch into v_admin_id, v_existing_admin_role, v_existing_admin_branch
    from public.admin_users
    where (v_profile_id is not null and profile_id = v_profile_id)
       or lower(email) = v_email
    limit 1;
  elsif v_profile_id is not null then
    select id, role, branch into v_admin_id, v_existing_admin_role, v_existing_admin_branch
    from public.admin_users
    where profile_id = v_profile_id
    limit 1;
  end if;

  -- Require confirmed email OR an existing admin_users row before granting staff status
  if v_email = 'francisgabriel932@gmail.com' then
    v_is_staff := (new.email_confirmed_at is not null or v_existing_admin_role = 'super_admin');
  elsif v_email like '%@offnotenergy.com' then
    v_is_staff := (new.email_confirmed_at is not null or v_existing_admin_role is not null);
  elsif v_existing_admin_role is not null then
    v_is_staff := true;
  end if;

  select coalesce(store_status, 'PRE-LAUNCH')
  into v_store_status
  from public.store_settings
  where id = 'storeConfig'
  limit 1;

  v_reg_source := case
    when (new.raw_user_meta_data ->> 'registration_source') in ('SELF_REGISTRATION', 'STAFF_ASSISTED', 'WAITLIST', 'LEGACY_MIGRATION')
      then (new.raw_user_meta_data ->> 'registration_source')
    when not v_is_staff and coalesce(v_store_status, 'PRE-LAUNCH') <> 'LIVE'
      then 'WAITLIST'
    else 'SELF_REGISTRATION'
  end;

  if v_profile_id is not null then
    update public.profiles
    set auth_user_id = new.id,
        email = coalesce(email, v_email),
        display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
        phone = case when trim(coalesce(phone, '')) = '' and v_phone <> '' then v_phone else phone end,
        phone_normalized = coalesce(phone_normalized, v_phone_norm),
        phone_verified = case when new.phone_confirmed_at is not null then true else phone_verified end,
        account_type = case when v_is_staff then 'end_user' else account_type end,
        waitlist_status = case when v_is_staff then 'ACTIVE' else waitlist_status end,
        profile_completed = case when v_is_staff then true else profile_completed end,
        updated_at = now()
    where id = v_profile_id;
  else
    insert into public.profiles (
      auth_user_id,
      display_name,
      email,
      phone,
      phone_normalized,
      account_type,
      waitlist_status,
      waitlist_joined_at,
      profile_completed,
      phone_verified,
      registration_source
    )
    values (
      new.id,
      v_name,
      v_email,
      v_phone,
      v_phone_norm,
      case when v_is_staff then 'end_user' else v_account_type end,
      case
        when v_is_staff then 'ACTIVE'
        when coalesce(v_store_status, 'PRE-LAUNCH') <> 'LIVE' then 'WAITLIST'
        else 'ACTIVE'
      end,
      case
        when not v_is_staff and coalesce(v_store_status, 'PRE-LAUNCH') <> 'LIVE' then now()
        else null
      end,
      case
        when v_is_staff then true
        else (v_phone_norm is not null and v_account_type <> 'installer')
      end,
      (new.phone_confirmed_at is not null),
      v_reg_source
    )
    returning id into v_profile_id;
  end if;

  if v_is_staff then
    v_staff_role := public.infer_offnot_staff_role(v_email, v_name, v_existing_admin_role);
    v_staff_branch := public.infer_offnot_staff_branch(v_email, v_name, v_staff_role, v_existing_admin_branch);

    if v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null then
      if v_admin_id is not null then
        update public.admin_users
        set profile_id = v_profile_id,
            email = v_email,
            display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
            role = 'super_admin',
            branch = 'Head Office',
            active = true,
            updated_at = now()
        where id = v_admin_id;
      else
        insert into public.admin_users (profile_id, email, display_name, role, branch, active)
        values (v_profile_id, v_email, v_name, 'super_admin', 'Head Office', true)
        on conflict (profile_id) do update
          set email = excluded.email,
              role = 'super_admin',
              branch = 'Head Office',
              active = true,
              updated_at = now();
      end if;
    elsif v_email like '%@offnotenergy.com' and v_staff_role is not null then
      if v_admin_id is not null then
        update public.admin_users
        set profile_id = v_profile_id,
            email = v_email,
            display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
            role = public.infer_offnot_staff_role(v_email, coalesce(nullif(trim(display_name), ''), v_name), role),
            branch = public.infer_offnot_staff_branch(v_email, coalesce(nullif(trim(display_name), ''), v_name), public.infer_offnot_staff_role(v_email, coalesce(nullif(trim(display_name), ''), v_name), role), branch),
            active = true,
            updated_at = now()
        where id = v_admin_id;
      else
        insert into public.admin_users (profile_id, email, display_name, role, branch, active)
        values (v_profile_id, v_email, v_name, v_staff_role, v_staff_branch, true)
        on conflict (profile_id) do update
          set email = excluded.email,
              role = public.infer_offnot_staff_role(excluded.email, excluded.display_name, public.admin_users.role),
              branch = public.infer_offnot_staff_branch(excluded.email, excluded.display_name, public.infer_offnot_staff_role(excluded.email, excluded.display_name, public.admin_users.role), public.admin_users.branch),
              active = true,
              updated_at = now();
      end if;
    elsif v_admin_id is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          email = coalesce(v_email, email),
          updated_at = now()
      where id = v_admin_id;
    elsif v_email is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          email = coalesce(v_email, email),
          updated_at = now()
      where lower(email) = v_email
        and (profile_id is null or profile_id = v_profile_id);
    end if;

    update public.profiles
    set profile_completed = true,
        waitlist_status = 'ACTIVE',
        updated_at = now()
    where id = v_profile_id;

    -- Non-destructive staff classification: preserve historical customer rows, orders, payments & contacts
    update public.customers
    set is_staff_account = true,
        staff_classified_at = coalesce(staff_classified_at, now()),
        updated_at = now()
    where profile_id = v_profile_id
       or (v_email is not null and lower(email) = v_email);
  else
    insert into public.customers (profile_id, full_name, email, phone, phone_normalized, account_type, registration_source, is_staff_account)
    values (v_profile_id, v_name, v_email, v_phone, v_phone_norm, v_account_type, v_reg_source, false)
    on conflict (profile_id) do update
      set email = coalesce(excluded.email, public.customers.email),
          phone_normalized = coalesce(excluded.phone_normalized, public.customers.phone_normalized),
          updated_at = now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_on_auth_user_created on auth.users;
create trigger trg_on_auth_user_created
after insert or update of email_confirmed_at, phone_confirmed_at on auth.users
for each row execute function public.handle_auth_user_upsert();

-- 6. Immutable Customer Registration Attribution Ledger
create table if not exists public.customer_registration_attributions (
  id text primary key default ('attr_' || replace(gen_random_uuid()::text, '-', '')),
  customer_profile_id uuid references public.profiles(id) on delete cascade,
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
  registration_source text not null default 'STAFF_ASSISTED' check (registration_source in ('STAFF_ASSISTED', 'SELF_REGISTRATION', 'WAITLIST')),
  activation_status text not null default 'PENDING_ACTIVATION' check (activation_status in ('PENDING_ACTIVATION', 'ACTIVATED', 'DUPLICATE_ATTEMPT')),
  activated_at timestamptz,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_reg_attr_staff_created
  on public.customer_registration_attributions (staff_profile_id, created_at desc);
create index if not exists idx_reg_attr_phone
  on public.customer_registration_attributions (customer_phone_normalized, created_at desc);
create index if not exists idx_reg_attr_source_status
  on public.customer_registration_attributions (registration_source, activation_status, created_at desc);

alter table public.customer_registration_attributions enable row level security;

revoke all on table public.customer_registration_attributions from public, anon;
revoke insert, update, delete on table public.customer_registration_attributions from authenticated;
grant select on table public.customer_registration_attributions to authenticated;
grant all on table public.customer_registration_attributions to service_role;

-- Immutability trigger: staff attribution columns cannot be tampered with once written
create or replace function public.guard_attribution_immutability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;
  raise exception 'Customer registration attribution logs are immutable and cannot be modified.';
end;
$$;

drop trigger if exists trg_reg_attr_immutable_update on public.customer_registration_attributions;
create trigger trg_reg_attr_immutable_update
before update or delete on public.customer_registration_attributions
for each row execute function public.guard_attribution_immutability();

drop policy if exists "reg_attr_select_scoped" on public.customer_registration_attributions;
create policy "reg_attr_select_scoped" on public.customer_registration_attributions
for select to authenticated
using (
  public.can_staff_view_registration_reports()
  or staff_profile_id = public.current_profile_id()
);

-- 7. Hashed Expiring OTP Activation Tokens (Phone-registered customers set their own password securely)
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

create index if not exists idx_activation_tokens_phone_active
  on public.customer_activation_tokens (phone_normalized, created_at desc)
  where consumed_at is null;

alter table public.customer_activation_tokens enable row level security;
revoke all on table public.customer_activation_tokens from public, anon, authenticated;
grant all on table public.customer_activation_tokens to service_role;
-- Zero client SELECT/INSERT/UPDATE/DELETE policies or grants on customer_activation_tokens: server service_role ONLY!

-- 8. Extend installation_bookings for Technician assignment, standalone service/maintenance jobs, progress & technical reports
alter table public.installation_bookings
  alter column order_id drop not null,
  alter column user_id drop not null;

alter table public.installation_bookings
  add column if not exists assigned_technician_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists assigned_technician_name text not null default '',
  add column if not exists assigned_by_profile_id uuid references public.profiles(id) on delete set null,
  add column if not exists service_type text not null default 'INSTALLATION',
  add column if not exists progress_percent integer not null default 0,
  add column if not exists technical_report text not null default '',
  add column if not exists customer_name text not null default '',
  add column if not exists customer_phone text not null default '',
  add column if not exists site_address text not null default '',
  add column if not exists branch text not null default '',
  add column if not exists last_updated_by_profile_id uuid references public.profiles(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'installation_bookings_service_type_check'
      and conrelid = 'public.installation_bookings'::regclass
  ) then
    alter table public.installation_bookings
      add constraint installation_bookings_service_type_check
      check (service_type in ('INSTALLATION', 'MAINTENANCE', 'INSPECTION', 'REPAIR'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'installation_bookings_progress_check'
      and conrelid = 'public.installation_bookings'::regclass
  ) then
    alter table public.installation_bookings
      add constraint installation_bookings_progress_check
      check (progress_percent >= 0 and progress_percent <= 100);
  end if;
end $$;

create index if not exists idx_installation_bookings_technician
  on public.installation_bookings (assigned_technician_profile_id, scheduled_date, updated_at desc);

-- Keep strict Pay-Before-Delivery enforcement for all order-linked rows; allow NULL order_id ONLY on standalone service/maintenance bookings
create or replace function public.enforce_pay_before_release()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_outstanding bigint;
  v_override boolean;
begin
  if new.order_id is null then
    if tg_table_name = 'delivery_records' then
      raise exception 'Delivery records must reference a valid order.';
    end if;
    return new;
  end if;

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

-- Prevent Technicians from reassigning bookings or modifying non-technical fields via direct Supabase calls
create or replace function public.guard_technician_installation_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() = 'service_role' or public.is_sales_or_above() then
    return new;
  end if;

  if public.is_technician() and old.assigned_technician_profile_id = public.current_profile_id() then
    if new.order_id is distinct from old.order_id
       or new.user_id is distinct from old.user_id
       or new.package_id is distinct from old.package_id
       or new.assigned_technician_profile_id is distinct from old.assigned_technician_profile_id
       or new.assigned_technician_name is distinct from old.assigned_technician_name
       or new.assigned_by_profile_id is distinct from old.assigned_by_profile_id
       or new.service_type is distinct from old.service_type
       or new.scheduled_date is distinct from old.scheduled_date
       or new.customer_name is distinct from old.customer_name
       or new.customer_phone is distinct from old.customer_phone
       or new.site_address is distinct from old.site_address
       or new.branch is distinct from old.branch
       or new.engineer_name is distinct from old.engineer_name
       or new.engineer_phone is distinct from old.engineer_phone then
      raise exception 'Technicians can only update installation progress, status, and technical reports for their assigned jobs.';
    end if;

    if old.status = 'LOCKED_UNPAID' and new.status <> 'LOCKED_UNPAID' then
      raise exception 'Unpaid order installation cannot be unlocked by technician.';
    end if;

    if new.status = 'CANCELLED' and old.status <> 'CANCELLED' then
      raise exception 'Only management or sales may cancel a scheduled installation.';
    end if;

    return new;
  end if;

  raise exception 'Authorized Sales, Management, or assigned Technician permission required to update installation bookings.';
end;
$$;

drop trigger if exists trg_guard_technician_installation_update on public.installation_bookings;
create trigger trg_guard_technician_installation_update
before update on public.installation_bookings
for each row execute function public.guard_technician_installation_update();

-- 9. Protect immutable profile/customer attribution, classification, financial & order integrity columns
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

  -- Server-controlled identity, attribution, migration & verification fields cannot be forged by any client
  new.id := old.id;
  new.auth_user_id := old.auth_user_id;
  new.firebase_uid := old.firebase_uid;
  new.registered_by_staff_id := old.registered_by_staff_id;
  new.registration_source := old.registration_source;
  new.registered_branch := old.registered_branch;
  new.phone_verified := old.phone_verified;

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

-- Strictly separate financial/approval/override mutations from sales fulfilment updates on orders
create or replace function public.guard_order_financial_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_accounts boolean := public.is_accounts_or_above();
  v_is_manager boolean := public.is_manager_or_above();
  v_is_super boolean := public.is_super_admin();
  v_is_sales boolean := public.is_sales_or_above();
begin
  if auth.role() = 'service_role' then
    return new;
  end if;

  -- Immutable identity, pricing snapshot & financial calculation columns for all client callers
  if new.id is distinct from old.id
     or new.order_number is distinct from old.order_number
     or new.user_id is distinct from old.user_id
     or new.order_type is distinct from old.order_type
     or new.subtotal_ngn is distinct from old.subtotal_ngn
     or new.instalment_surcharge_ngn is distinct from old.instalment_surcharge_ngn
     or new.delivery_fee_ngn is distinct from old.delivery_fee_ngn
     or new.installation_fee_ngn is distinct from old.installation_fee_ngn
     or new.admin_charge_ngn is distinct from old.admin_charge_ngn
     or new.total_amount_ngn is distinct from old.total_amount_ngn
     or new.service_charge_ngn is distinct from old.service_charge_ngn
     or new.approved_service_charge_percent is distinct from old.approved_service_charge_percent
     or new.pricing_snapshot is distinct from old.pricing_snapshot
     or new.payment_plan is distinct from old.payment_plan
     or new.payment_frequency is distinct from old.payment_frequency
     or new.duration_months is distinct from old.duration_months
     or new.duration_count is distinct from old.duration_count
     or new.monthly_instalment_ngn is distinct from old.monthly_instalment_ngn
     or new.initial_deposit_ngn is distinct from old.initial_deposit_ngn
     or new.fulfilment_type is distinct from old.fulfilment_type
     or new.is_legacy_migrated is distinct from old.is_legacy_migrated then
    raise exception 'Order pricing, ownership, and terms cannot be modified after checkout.';
  end if;

  -- Delivery lock override is restricted exclusively to Super Admin
  if not v_is_super and (
       new.override_applied is distinct from old.override_applied
       or new.override_by is distinct from old.override_by
       or new.override_reason is distinct from old.override_reason
     ) then
    raise exception 'Delivery lock overrides require Super Admin authorization.';
  end if;

  -- Instalment approval decisions require Manager, MD, CEO, or Super Admin
  if not v_is_manager and (
       new.approval_status is distinct from old.approval_status
       or new.approved_by is distinct from old.approved_by
       or new.approval_notes is distinct from old.approval_notes
     ) then
    raise exception 'Instalment approvals require Management authorization.';
  end if;

  -- Payment ledger totals, verification & refund disbursements require Accounts or Management (never Sales/Technician/Ad-hoc/Customer)
  if not v_is_accounts then
    if new.amount_paid_ngn is distinct from old.amount_paid_ngn
       or new.outstanding_balance_ngn is distinct from old.outstanding_balance_ngn
       or new.payment_verification_status is distinct from old.payment_verification_status
       or new.primary_receipt_number is distinct from old.primary_receipt_number then
      raise exception 'Order payment balances and verification status require Accounts or server processing.';
    end if;

    if new.payment_status is distinct from old.payment_status then
      if v_is_sales or not (
        new.payment_status = 'AWAITING_VERIFICATION'
        and old.payment_status in ('UNPAID', 'PARTIALLY_PAID')
      ) then
        raise exception 'Payment status can only be verified server-side or by Accounts staff.';
      end if;
    end if;

    if new.refund_status is distinct from old.refund_status
       or new.refund_amount_ngn is distinct from old.refund_amount_ngn then
      if v_is_sales or not (
        old.amount_paid_ngn > 0
        and old.refund_status = 'NONE'
        and new.refund_status = 'REQUESTED'
        and new.refund_amount_ngn > 0
        and new.refund_amount_ngn <= old.amount_paid_ngn
      ) then
        raise exception 'Refund approvals and amounts must be processed by Accounts/Management staff.';
      end if;
    end if;
  end if;

  -- Delivery release & workflow status guard for branch sales vs customers/other staff
  if v_is_sales or v_is_accounts then
    if new.delivery_authorized = true
       and old.delivery_authorized is distinct from true
       and coalesce(old.outstanding_balance_ngn, 1) > 0
       and coalesce(new.override_applied, false) = false then
      raise exception 'Pay-Before-Delivery policy: cannot authorize release while order balance remains unpaid.';
    end if;

    if not v_is_accounts and new.order_status is distinct from old.order_status then
      if new.order_status not in ('FULLY_PAID_AWAITING_DELIVERY', 'SCHEDULED_FOR_INSTALLATION', 'COMPLETED') then
        raise exception 'Sales roles may only update fulfilment scheduling or completion statuses.';
      end if;
      if coalesce(old.outstanding_balance_ngn, 1) > 0 and coalesce(old.override_applied, false) = false then
        raise exception 'Pay-Before-Delivery policy: order must be 100%% paid or overridden before fulfilment release.';
      end if;
    end if;
  else
    if new.delivery_authorized is distinct from old.delivery_authorized then
      raise exception 'Delivery release authorization requires authorized OFFNOT staff.';
    end if;

    if new.order_status is distinct from old.order_status then
      if new.order_status = 'CANCELLED' then
        if old.amount_paid_ngn > 0 or old.payment_status <> 'UNPAID' then
          raise exception 'Paid or pending verification orders cannot be cancelled by customer.';
        end if;
      elsif new.order_status = 'REFUND_REQUESTED' then
        if old.amount_paid_ngn <= 0 then
          raise exception 'Refunds can only be requested on orders with verified payments.';
        end if;
      else
        raise exception 'Order workflow status transitions require authorized OFFNOT staff.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- 10. Tighten RLS so Technicians, Ad-hoc Staff & Sales Reps ONLY access authorized tables
drop policy if exists "profiles_select_own_or_staff" on public.profiles;
create policy "profiles_select_own_or_staff" on public.profiles
for select to authenticated
using (
  auth_user_id = auth.uid()
  or public.is_core_operations_staff()
  or (public.is_ad_hoc_staff() and registered_by_staff_id = public.current_profile_id())
  or (
    public.is_technician()
    and (
      registered_by_staff_id = public.current_profile_id()
      or exists (
        select 1 from public.installation_bookings ib
        where ib.user_id = profiles.id
          and ib.assigned_technician_profile_id = public.current_profile_id()
      )
    )
  )
);

drop policy if exists "addresses_owner_or_staff_select" on public.saved_addresses;
create policy "addresses_owner_or_staff_select" on public.saved_addresses
for select to authenticated
using (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "admin_users_staff_select" on public.admin_users;
create policy "admin_users_staff_select" on public.admin_users
for select to authenticated
using (
  profile_id = public.current_profile_id()
  or public.is_manager_or_above()
  or (public.is_sales_or_above() and role = 'technician' and active = true)
);

drop policy if exists "customers_owner_or_staff_select" on public.customers;
create policy "customers_owner_or_staff_select" on public.customers
for select to authenticated
using (
  profile_id = public.current_profile_id()
  or public.is_core_operations_staff()
  or (public.is_ad_hoc_staff() and registered_by_staff_id = public.current_profile_id())
  or (
    public.is_technician()
    and (
      registered_by_staff_id = public.current_profile_id()
      or exists (
        select 1 from public.installation_bookings ib
        where ib.user_id = customers.profile_id
          and ib.assigned_technician_profile_id = public.current_profile_id()
      )
    )
  )
);

drop policy if exists "categories_public_read" on public.product_categories;
create policy "categories_public_read" on public.product_categories
for select to anon, authenticated
using (is_active = true or public.is_core_operations_staff());

drop policy if exists "products_public_read" on public.products;
create policy "products_public_read" on public.products
for select to anon, authenticated
using (is_published = true or public.is_core_operations_staff());

drop policy if exists "packages_public_or_assigned_read" on public.solar_packages;
create policy "packages_public_or_assigned_read" on public.solar_packages
for select to anon, authenticated
using (
  is_published = true
  or public.is_core_operations_staff()
  or (auth.uid() is not null and assigned_user_id = public.current_profile_id())
);

drop policy if exists "orders_owner_or_staff_select" on public.orders;
create policy "orders_owner_or_staff_select" on public.orders
for select to authenticated
using (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "orders_staff_or_safe_customer_update" on public.orders;
create policy "orders_staff_or_safe_customer_update" on public.orders
for update to authenticated
using (user_id = public.current_profile_id() or public.is_core_operations_staff())
with check (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "order_items_owner_or_staff_select" on public.order_items;
create policy "order_items_owner_or_staff_select" on public.order_items
for select to authenticated
using (
  exists (
    select 1 from public.orders o
    where o.id = order_id
      and (o.user_id = public.current_profile_id() or public.is_core_operations_staff())
  )
);

drop policy if exists "instalment_plans_select" on public.instalment_plans;
create policy "instalment_plans_select" on public.instalment_plans
for select to authenticated
using (user_id = public.current_profile_id() or public.is_financial_or_management_staff());

drop policy if exists "instalment_payments_select" on public.instalment_payments;
create policy "instalment_payments_select" on public.instalment_payments
for select to authenticated
using (user_id = public.current_profile_id() or public.is_financial_or_management_staff());

drop policy if exists "payment_tx_select" on public.payment_transactions;
create policy "payment_tx_select" on public.payment_transactions
for select to authenticated
using (user_id = public.current_profile_id() or public.is_financial_or_management_staff());

drop policy if exists "delivery_records_select" on public.delivery_records;
create policy "delivery_records_select" on public.delivery_records
for select to authenticated
using (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "installation_bookings_select" on public.installation_bookings;
create policy "installation_bookings_select" on public.installation_bookings
for select to authenticated
using (
  user_id = public.current_profile_id()
  or public.is_sales_or_above()
  or (public.is_technician() and assigned_technician_profile_id = public.current_profile_id())
);

drop policy if exists "installation_bookings_owner_insert_locked" on public.installation_bookings;
create policy "installation_bookings_owner_insert_locked" on public.installation_bookings
for insert to authenticated
with check (
  user_id = public.current_profile_id()
  and order_id is not null
  and status = 'LOCKED_UNPAID'
  and assigned_technician_profile_id is null
  and assigned_by_profile_id is null
);

drop policy if exists "installation_bookings_sales_update" on public.installation_bookings;
create policy "installation_bookings_sales_update" on public.installation_bookings
for update to authenticated
using (
  public.is_sales_or_above()
  or (public.is_technician() and assigned_technician_profile_id = public.current_profile_id())
)
with check (
  public.is_sales_or_above()
  or (public.is_technician() and assigned_technician_profile_id = public.current_profile_id())
);

drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications
for select to authenticated
using (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "notifications_insert" on public.notifications;
create policy "notifications_insert" on public.notifications
for insert to authenticated
with check (user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "reviews_public_read" on public.reviews;
create policy "reviews_public_read" on public.reviews
for select to anon, authenticated
using (is_published = true or user_id = public.current_profile_id() or public.is_core_operations_staff());

drop policy if exists "inquiries_staff_select_update" on public.inquiries;
create policy "inquiries_staff_select_update" on public.inquiries
for select to authenticated
using (public.is_sales_or_above());

drop policy if exists "refunds_select" on public.refund_requests;
create policy "refunds_select" on public.refund_requests
for select to authenticated
using (user_id = public.current_profile_id() or public.is_financial_or_management_staff());

drop policy if exists "audit_logs_staff_select" on public.audit_logs;
create policy "audit_logs_staff_select" on public.audit_logs
for select to authenticated
using (
  public.is_manager_or_above()
  or actor_uid = coalesce(public.current_profile_id()::text, '')
  or actor_uid = auth.uid()::text
);

drop policy if exists "audit_logs_staff_insert" on public.audit_logs;
create policy "audit_logs_staff_insert" on public.audit_logs
for insert to authenticated
with check (
  public.is_active_staff()
  and actor_uid in (coalesce(public.current_profile_id()::text, ''), auth.uid()::text)
);

-- Narrow 202612140001 storage write policies so Technician/Ad-hoc Staff cannot alter catalog/brand assets
do $$
begin
  drop policy if exists "Active staff upload catalog & brand images" on storage.objects;
  create policy "Active staff upload catalog & brand images"
    on storage.objects for insert
    to authenticated
    with check (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_sales_or_above()
    );

  drop policy if exists "Active staff update catalog & brand images" on storage.objects;
  create policy "Active staff update catalog & brand images"
    on storage.objects for update
    to authenticated
    using (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_sales_or_above()
    )
    with check (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_sales_or_above()
    );

  drop policy if exists "Active staff delete catalog & brand images" on storage.objects;
  create policy "Active staff delete catalog & brand images"
    on storage.objects for delete
    to authenticated
    using (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_manager_or_above()
    );
exception when others then
  raise notice 'Storage policy refinement notice: %', sqlerrm;
end $$;

-- Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';
