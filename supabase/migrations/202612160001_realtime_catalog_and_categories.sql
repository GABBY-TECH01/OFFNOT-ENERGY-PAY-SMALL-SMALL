-- ============================================================================
-- OFFNOT ENERGY — Additive Real-Time Storefront Sync & Privacy Verification SQL
-- ============================================================================
-- SAFETY GUARANTEE:
--   * Strictly additive and idempotent (safe to execute more than once).
--   * Does NOT delete, reset, truncate, drop, or overwrite any existing table,
--     product, price, solar package, customer account, order, setting, or image.
--   * Does NOT weaken or remove any existing Row-Level Security (RLS) policy.
--   * Explicitly guarantees unauthenticated (anon) callers cannot read private
--     customer, order, payment, notification, refund, staff, or audit tables.
--   * Review this complete script before running it manually in Supabase SQL Editor.
-- ============================================================================

-- 1. Verify Row-Level Security (RLS) is enabled across all storefront and private tables
do $$
declare
  tbl text;
  rls_tables text[] := array[
    'products',
    'inventory',
    'solar_packages',
    'banners',
    'featured_sections',
    'flash_sales',
    'store_settings',
    'reviews',
    'product_categories',
    'orders',
    'order_items',
    'payment_transactions',
    'instalment_plans',
    'instalment_payments',
    'delivery_records',
    'installation_bookings',
    'notifications',
    'refund_requests',
    'inquiries',
    'profiles',
    'customers',
    'admin_users',
    'audit_logs'
  ];
begin
  foreach tbl in array rls_tables loop
    if exists (
      select 1
      from information_schema.tables
      where table_schema = 'public'
        and table_name = tbl
    ) then
      execute format('alter table public.%I enable row level security', tbl);
    end if;
  end loop;
end
$$;

-- 2. Idempotently add storefront and user-scoped tables to supabase_realtime
--    Note: Customer/financial tables (`orders`, `payment_transactions`,
--    `notifications`, `refund_requests`) remain strictly protected by `to authenticated`
--    RLS policies (`user_id = current_profile_id()` or authorized staff).
do $$
declare
  tbl text;
  realtime_tables text[] := array[
    'products',
    'inventory',
    'solar_packages',
    'banners',
    'featured_sections',
    'flash_sales',
    'store_settings',
    'reviews',
    'product_categories',
    'orders',
    'payment_transactions',
    'notifications',
    'refund_requests'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array realtime_tables loop
      if exists (
        select 1
        from information_schema.tables
        where table_schema = 'public'
          and table_name = tbl
      ) then
        if not exists (
          select 1
          from pg_publication_tables
          where pubname = 'supabase_realtime'
            and schemaname = 'public'
            and tablename = tbl
        ) then
          execute format('alter publication supabase_realtime add table public.%I', tbl);
        end if;
      end if;
    end loop;
  end if;
end
$$;

-- 3. Explicitly revoke unauthenticated (anon) privileges from all private customer,
--    payment, notification, refund, staff, and internal audit tables.
do $$
declare
  tbl text;
  private_tables text[] := array[
    'orders',
    'order_items',
    'payment_transactions',
    'instalment_plans',
    'instalment_payments',
    'delivery_records',
    'installation_bookings',
    'notifications',
    'refund_requests',
    'profiles',
    'customers',
    'admin_users',
    'audit_logs',
    'paystack_webhook_events',
    'payment_verification_audit'
  ];
begin
  foreach tbl in array private_tables loop
    if exists (
      select 1
      from information_schema.tables
      where table_schema = 'public'
        and table_name = tbl
    ) then
      execute format('revoke all on table public.%I from anon', tbl);
    end if;
  end loop;

  -- Inquiries allow public form INSERT via RLS, but anon must never SELECT/UPDATE/DELETE
  if exists (
    select 1
    from information_schema.tables
    where table_schema = 'public'
      and table_name = 'inquiries'
  ) then
    revoke select, update, delete on table public.inquiries from anon;
  end if;
end
$$;

-- 4. Verify read grants on public storefront tables (row visibility remains governed by RLS)
do $$
declare
  tbl text;
  public_read_tables text[] := array[
    'product_categories',
    'products',
    'inventory',
    'solar_packages',
    'banners',
    'featured_sections',
    'flash_sales',
    'store_settings',
    'reviews'
  ];
begin
  foreach tbl in array public_read_tables loop
    if exists (
      select 1
      from information_schema.tables
      where table_schema = 'public'
        and table_name = tbl
    ) then
      execute format('grant select on table public.%I to anon, authenticated', tbl);
    end if;
  end loop;
end
$$;

-- 5. Refresh PostgREST schema cache cleanly
notify pgrst, 'reload schema';
