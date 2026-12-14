-- ============================================================================
-- OFFNOT ENERGY — Standalone Production-Safe Rollback Script for
-- Migration: 202612150001_staff_roles_attribution_onboarding.sql
--
-- DESIGN PRINCIPLES:
--   1. ZERO data destruction: Never executes DROP TABLE, DROP COLUMN, TRUNCATE,
--      or DELETE against profiles, customers, orders, payment_transactions,
--      instalment_plans, installation_bookings, or attribution records.
--   2. Complete functional rollback: Restores all modified functions, triggers,
--      constraints (safely when no violating records exist), and ALL 21+ RLS &
--      Storage policies to their pre-202612150001 state (202612070001,
--      202612070002, 202612120001, 202612120002, and 202612140001).
--   3. Non-destructive customer preservation: Unlike pre-audit 202612120002,
--      the restored handle_auth_user_upsert() DOES NOT execute DELETE FROM
--      public.customers — historical customer rows remain safely preserved.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Drop new triggers & trigger functions added by 202612150001
-- ----------------------------------------------------------------------------
drop trigger if exists trg_guard_technician_installation_update on public.installation_bookings;
drop function if exists public.guard_technician_installation_update();

drop trigger if exists trg_guard_customer_columns on public.customers;
drop function if exists public.guard_customer_sensitive_columns();

drop trigger if exists trg_reg_attr_immutable_update on public.customer_registration_attributions;
drop function if exists public.guard_attribution_immutability();

-- Lock down new attribution & activation tables from client roles (without dropping data)
do $$
begin
  if to_regclass('public.customer_registration_attributions') is not null then
    drop policy if exists "reg_attr_select_scoped" on public.customer_registration_attributions;
    revoke all on table public.customer_registration_attributions from public, anon, authenticated;
    grant all on table public.customer_registration_attributions to service_role;
  end if;

  if to_regclass('public.customer_activation_tokens') is not null then
    revoke all on table public.customer_activation_tokens from public, anon, authenticated;
    grant all on table public.customer_activation_tokens to service_role;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- 2. Restore ALL RLS & Storage policies BEFORE dropping 202612150001 helper
--    functions (avoids CASCADE hiding any missed policy dependency)
-- ----------------------------------------------------------------------------

-- 2a. PROFILES
drop policy if exists "profiles_select_own_or_staff" on public.profiles;
create policy "profiles_select_own_or_staff" on public.profiles
for select to authenticated
using (auth_user_id = auth.uid() or public.is_active_staff());

-- 2b. SAVED ADDRESSES
drop policy if exists "addresses_owner_or_staff_select" on public.saved_addresses;
create policy "addresses_owner_or_staff_select" on public.saved_addresses
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

-- 2c. ADMIN USERS
drop policy if exists "admin_users_staff_select" on public.admin_users;
create policy "admin_users_staff_select" on public.admin_users
for select to authenticated
using (profile_id = public.current_profile_id() or public.is_active_staff());

-- 2d. CUSTOMERS
drop policy if exists "customers_owner_or_staff_select" on public.customers;
create policy "customers_owner_or_staff_select" on public.customers
for select to authenticated
using (profile_id = public.current_profile_id() or public.is_active_staff());

-- 2e. PRODUCT CATEGORIES, PRODUCTS, SOLAR PACKAGES
drop policy if exists "categories_public_read" on public.product_categories;
create policy "categories_public_read" on public.product_categories
for select to anon, authenticated
using (is_active = true or public.is_active_staff());

drop policy if exists "products_public_read" on public.products;
create policy "products_public_read" on public.products
for select to anon, authenticated
using (is_published = true or public.is_active_staff());

drop policy if exists "packages_public_or_assigned_read" on public.solar_packages;
create policy "packages_public_or_assigned_read" on public.solar_packages
for select to anon, authenticated
using (
  is_published = true
  or public.is_active_staff()
  or (auth.uid() is not null and assigned_user_id = public.current_profile_id())
);

-- 2f. ORDERS & ORDER ITEMS
drop policy if exists "orders_owner_or_staff_select" on public.orders;
create policy "orders_owner_or_staff_select" on public.orders
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "orders_staff_or_safe_customer_update" on public.orders;
create policy "orders_staff_or_safe_customer_update" on public.orders
for update to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff())
with check (user_id = public.current_profile_id() or public.is_active_staff());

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

-- 2g. INSTALMENT PLANS, INSTALMENT PAYMENTS, PAYMENT TRANSACTIONS
drop policy if exists "instalment_plans_select" on public.instalment_plans;
create policy "instalment_plans_select" on public.instalment_plans
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "instalment_payments_select" on public.instalment_payments;
create policy "instalment_payments_select" on public.instalment_payments
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "payment_tx_select" on public.payment_transactions;
create policy "payment_tx_select" on public.payment_transactions
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

-- 2h. DELIVERY RECORDS & INSTALLATION BOOKINGS
drop policy if exists "delivery_records_select" on public.delivery_records;
create policy "delivery_records_select" on public.delivery_records
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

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

-- 2i. NOTIFICATIONS, REVIEWS, INQUIRIES, REFUNDS, AUDIT LOGS
drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "notifications_insert" on public.notifications;
create policy "notifications_insert" on public.notifications
for insert to authenticated
with check (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "reviews_public_read" on public.reviews;
create policy "reviews_public_read" on public.reviews
for select to anon, authenticated
using (is_published = true or user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "inquiries_staff_select_update" on public.inquiries;
create policy "inquiries_staff_select_update" on public.inquiries
for select to authenticated
using (public.is_active_staff());

drop policy if exists "refunds_select" on public.refund_requests;
create policy "refunds_select" on public.refund_requests
for select to authenticated
using (user_id = public.current_profile_id() or public.is_active_staff());

drop policy if exists "audit_logs_staff_select" on public.audit_logs;
create policy "audit_logs_staff_select" on public.audit_logs
for select to authenticated
using (public.is_active_staff());

drop policy if exists "audit_logs_staff_insert" on public.audit_logs;
create policy "audit_logs_staff_insert" on public.audit_logs
for insert to authenticated
with check (public.is_active_staff());

-- 2j. STORAGE OBJECTS (Restore 202612140001 baseline policies)
do $$
begin
  drop policy if exists "Active staff upload catalog & brand images" on storage.objects;
  create policy "Active staff upload catalog & brand images"
    on storage.objects for insert
    to authenticated
    with check (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_active_staff()
    );

  drop policy if exists "Active staff update catalog & brand images" on storage.objects;
  create policy "Active staff update catalog & brand images"
    on storage.objects for update
    to authenticated
    using (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_active_staff()
    )
    with check (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_active_staff()
    );

  drop policy if exists "Active staff delete catalog & brand images" on storage.objects;
  create policy "Active staff delete catalog & brand images"
    on storage.objects for delete
    to authenticated
    using (
      bucket_id in ('product-images', 'package-images', 'brand-assets')
      and public.is_active_staff()
    );
exception when others then
  raise notice 'Storage policy restore notice: %', sqlerrm;
end $$;

-- ----------------------------------------------------------------------------
-- 3. Drop helper functions introduced by 202612150001
-- ----------------------------------------------------------------------------
drop function if exists public.can_staff_view_registration_reports();
drop function if exists public.can_staff_register_customers();
drop function if exists public.is_ad_hoc_staff();
drop function if exists public.is_technician();
drop function if exists public.is_financial_or_management_staff();
drop function if exists public.is_core_operations_staff();
drop function if exists public.normalize_phone_digits(text);

-- ----------------------------------------------------------------------------
-- 4. Restore modified PostgreSQL functions & triggers to baseline definitions
-- ----------------------------------------------------------------------------

-- 4a. Restore infer_offnot_staff_role (202612120002 baseline with search_path)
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
begin
  if p_existing_role = 'super_admin' then
    return 'super_admin';
  end if;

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

  if p_existing_role in ('ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff') then
    return p_existing_role;
  end if;

  if v_local like '%manager%' or v_name ~ '\bmanager\b' then
    return 'manager';
  end if;

  if v_local like '%account%' or v_local like '%finance%' or v_local like '%audit%' or v_name like '%account%' then
    return 'accounts_staff';
  end if;

  return 'sales_rep';
end;
$$;

-- 4b. Restore infer_offnot_staff_branch (202612120002 baseline with search_path)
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

-- 4c. Restore guard_profile_sensitive_columns (202612120001 baseline)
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
  if not public.is_super_admin() and not public.is_manager_or_above() then
    new.disabled := old.disabled;
    new.suspended_at := old.suspended_at;
    new.suspended_reason := old.suspended_reason;
    new.waitlist_status := old.waitlist_status;
    new.waitlist_joined_at := old.waitlist_joined_at;
    new.launch_notified_at := old.launch_notified_at;
    new.launch_sms_status := old.launch_sms_status;
    new.launch_email_status := old.launch_email_status;
  end if;
  return new;
end;
$$;

-- 4d. Restore guard_order_financial_integrity (202612120001 baseline)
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
       or new.amount_paid_ngn is distinct from old.amount_paid_ngn
       or new.outstanding_balance_ngn is distinct from old.outstanding_balance_ngn
       or new.service_charge_ngn is distinct from old.service_charge_ngn
       or new.approved_service_charge_percent is distinct from old.approved_service_charge_percent
       or new.pricing_snapshot is distinct from old.pricing_snapshot
       or new.payment_plan is distinct from old.payment_plan
       or new.payment_frequency is distinct from old.payment_frequency
       or new.duration_months is distinct from old.duration_months
       or new.duration_count is distinct from old.duration_count
       or new.monthly_instalment_ngn is distinct from old.monthly_instalment_ngn
       or new.initial_deposit_ngn is distinct from old.initial_deposit_ngn
       or new.delivery_authorized is distinct from old.delivery_authorized
       or new.override_applied is distinct from old.override_applied
       or new.override_by is distinct from old.override_by
       or new.override_reason is distinct from old.override_reason
       or new.approval_status is distinct from old.approval_status
       or new.approved_by is distinct from old.approved_by
       or new.payment_verification_status is distinct from old.payment_verification_status
       or new.primary_receipt_number is distinct from old.primary_receipt_number
       or new.fulfilment_type is distinct from old.fulfilment_type
       or new.is_legacy_migrated is distinct from old.is_legacy_migrated then
      raise exception 'Order pricing, ownership, verification, and delivery release fields require authorized processing.';
    end if;

    if new.payment_status is distinct from old.payment_status then
      if not (
        new.payment_status = 'AWAITING_VERIFICATION'
        and old.payment_status in ('UNPAID', 'PARTIALLY_PAID')
      ) then
        raise exception 'Payment status can only be verified server-side or by authorized management.';
      end if;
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

    if new.refund_status is distinct from old.refund_status
       or new.refund_amount_ngn is distinct from old.refund_amount_ngn then
      if not (
        old.amount_paid_ngn > 0
        and old.refund_status = 'NONE'
        and new.refund_status = 'REQUESTED'
        and new.refund_amount_ngn > 0
        and new.refund_amount_ngn <= old.amount_paid_ngn
      ) then
        raise exception 'Refund approvals and amounts must be processed by authorized management.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- 4e. Restore enforce_pay_before_release (202612070001 baseline, safe for existing standalone rows)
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

-- 4f. Restore handle_auth_user_upsert() & trigger NON-DESTRUCTIVELY
--     (Preserves 202612120002 behavior + email confirmation gate, NEVER deletes customers)
create or replace function public.handle_auth_user_upsert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_name text;
  v_phone text;
  v_account_type text;
  v_profile_id uuid;
  v_admin_id uuid;
  v_existing_admin_role text;
  v_existing_admin_branch text;
  v_is_staff boolean := false;
  v_target_role text;
  v_target_branch text;
begin
  v_email := nullif(lower(trim(coalesce(new.email, ''))), '');
  v_name := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    case when v_email is not null then split_part(v_email, '@', 1) else null end,
    'OFFNOT User'
  );
  v_phone := coalesce(trim(new.raw_user_meta_data ->> 'phone'), nullif(trim(coalesce(new.phone, '')), ''), '');
  v_account_type := case
    when (new.raw_user_meta_data ->> 'account_type') = 'installer' then 'installer'
    else 'end_user'
  end;

  select id into v_profile_id
  from public.profiles
  where auth_user_id = new.id
     or (v_email is not null and lower(email) = v_email)
  limit 1;

  select id, role, branch into v_admin_id, v_existing_admin_role, v_existing_admin_branch
  from public.admin_users
  where (v_email is not null and lower(email) = v_email)
     or (v_profile_id is not null and profile_id = v_profile_id)
  limit 1;

  if v_existing_admin_role is not null
     or (v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null)
     or (v_email like '%@offnotenergy.com' and new.email_confirmed_at is not null) then
    v_is_staff := true;
  end if;

  if v_profile_id is not null then
    update public.profiles
    set auth_user_id = new.id,
        email = coalesce(email, v_email),
        display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
        account_type = case when v_is_staff then 'end_user' else account_type end,
        waitlist_status = case when v_is_staff then 'ACTIVE' else waitlist_status end,
        updated_at = now()
    where id = v_profile_id;
  else
    insert into public.profiles (auth_user_id, display_name, email, phone, account_type, waitlist_status)
    values (
      new.id,
      v_name,
      v_email,
      v_phone,
      case when v_is_staff then 'end_user' else v_account_type end,
      case when v_is_staff then 'ACTIVE' else 'WAITLIST' end
    )
    returning id into v_profile_id;
  end if;

  if v_email = 'francisgabriel932@gmail.com' and new.email_confirmed_at is not null then
    if v_admin_id is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          role = 'super_admin',
          branch = 'Head Office',
          active = true,
          updated_at = now()
      where id = v_admin_id;
    else
      insert into public.admin_users (profile_id, email, display_name, role, branch, active)
      values (v_profile_id, v_email, v_name, 'super_admin', 'Head Office', true)
      on conflict (profile_id) do update
        set role = 'super_admin',
            active = true,
            updated_at = now();
    end if;

    update public.customers
    set is_staff_account = true,
        staff_classified_at = coalesce(staff_classified_at, now()),
        updated_at = now()
    where profile_id = v_profile_id or (v_email is not null and lower(email) = v_email);

    return new;
  end if;

  if v_is_staff and v_email is not null then
    v_target_role := public.infer_offnot_staff_role(v_email, v_name, v_existing_admin_role);
    v_target_branch := public.infer_offnot_staff_branch(v_email, v_name, v_target_role, v_existing_admin_branch);

    if v_admin_id is not null then
      update public.admin_users
      set profile_id = v_profile_id,
          email = v_email,
          display_name = case when trim(coalesce(display_name, '')) = '' then v_name else display_name end,
          role = v_target_role,
          branch = v_target_branch,
          active = true,
          updated_at = now()
      where id = v_admin_id;
    else
      insert into public.admin_users (profile_id, email, display_name, role, branch, active)
      values (v_profile_id, v_email, v_name, v_target_role, v_target_branch, true)
      on conflict (profile_id) do update
        set role = public.infer_offnot_staff_role(v_email, v_name, public.admin_users.role),
            branch = public.infer_offnot_staff_branch(v_email, v_name, public.infer_offnot_staff_role(v_email, v_name, public.admin_users.role), public.admin_users.branch),
            active = true,
            updated_at = now();
    end if;

    update public.customers
    set is_staff_account = true,
        staff_classified_at = coalesce(staff_classified_at, now()),
        updated_at = now()
    where profile_id = v_profile_id or lower(email) = v_email;
  else
    insert into public.customers (profile_id, full_name, email, phone, account_type)
    values (v_profile_id, v_name, v_email, v_phone, v_account_type)
    on conflict (profile_id) do update
      set email = coalesce(excluded.email, public.customers.email),
          updated_at = now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_on_auth_user_created on auth.users;
create trigger trg_on_auth_user_created
after insert or update of email_confirmed_at on auth.users
for each row execute function public.handle_auth_user_upsert();

-- ----------------------------------------------------------------------------
-- 5. Safely revert constraints & indexes (NEVER breaks or deletes existing rows)
-- ----------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_registration_source_check;
alter table public.installation_bookings drop constraint if exists installation_bookings_service_type_check;
alter table public.installation_bookings drop constraint if exists installation_bookings_progress_check;

drop index if exists public.idx_profiles_phone_normalized;
drop index if exists public.idx_customers_phone_normalized;
drop index if exists public.idx_customers_registered_by_staff;
drop index if exists public.idx_customers_staff_classification;
drop index if exists public.idx_installation_bookings_technician;

do $$
begin
  -- Restore strict NOT NULL on profiles.email ONLY if no phone-only profile rows exist
  if not exists (select 1 from public.profiles where email is null or btrim(email) = '') then
    drop index if exists public.idx_profiles_email_lower;
    alter table public.profiles alter column email set not null;
    create unique index if not exists idx_profiles_email_lower on public.profiles (lower(email));
  else
    raise notice 'Rollback preserved nullable profiles.email because phone-only profile records exist.';
  end if;

  -- Restore strict NOT NULL on customers.email ONLY if no phone-only customer rows exist
  if not exists (select 1 from public.customers where email is null or btrim(email) = '') then
    drop index if exists public.idx_customers_email_lower;
    alter table public.customers alter column email set not null;
    create unique index if not exists idx_customers_email_lower on public.customers (lower(email));
  else
    raise notice 'Rollback preserved nullable customers.email because phone-only customer records exist.';
  end if;

  -- Restore strict NOT NULL on installation_bookings ONLY if no standalone service bookings exist
  if not exists (select 1 from public.installation_bookings where order_id is null or user_id is null) then
    alter table public.installation_bookings
      alter column order_id set not null,
      alter column user_id set not null;
  else
    raise notice 'Rollback preserved nullable installation_bookings(order_id, user_id) because standalone bookings exist.';
  end if;

  -- Restore pre-202612150001 role check constraints ONLY if no technician/ad_hoc_staff staff rows exist
  if not exists (select 1 from public.admin_users where role in ('technician', 'ad_hoc_staff')) then
    alter table public.admin_users drop constraint if exists admin_users_role_check;
    alter table public.admin_users
      add constraint admin_users_role_check
      check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff'));

    delete from public.role_permissions where role in ('technician', 'ad_hoc_staff');

    alter table public.role_permissions drop constraint if exists role_permissions_role_check;
    alter table public.role_permissions
      add constraint role_permissions_role_check
      check (role in ('super_admin', 'ceo', 'managing_director', 'manager', 'sales_rep', 'sales_staff', 'accounts_staff'));
  else
    raise notice 'Rollback preserved technician/ad_hoc_staff role_check because active staff rows use those roles.';
  end if;
end $$;

-- Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';

commit;

-- ----------------------------------------------------------------------------
-- 6. Post-Rollback Verification Queries (non-destructive)
-- ----------------------------------------------------------------------------
select count(*) as profiles_count from public.profiles;
select count(*) as customers_count from public.customers;
select count(*) as orders_count from public.orders;
select count(*) as payments_count from public.payment_transactions;
select count(*) as admin_users_count from public.admin_users;
