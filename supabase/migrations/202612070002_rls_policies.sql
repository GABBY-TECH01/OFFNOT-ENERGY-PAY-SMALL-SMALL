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
