-- ============================================================================
-- OFFNOT ENERGY — READ-ONLY SUPABASE SCHEMA & REFERRAL DIAGNOSTIC AUDIT
-- SAFE: SELECT queries ONLY. Zero writes, zero DDL, zero deletes.
-- Run in Supabase SQL Editor to verify the live production database state.
-- ============================================================================

-- 1. Core & Referral Tables Presence + RLS Status
select
  t.table_name,
  case when pt.tablename is not null then true else false end as table_exists,
  coalesce(c.relrowsecurity, false) as rls_enabled
from (
  values
    ('admin_users'), ('audit_logs'), ('banners'), ('customer_activation_tokens'),
    ('customer_referral_codes'), ('customer_registration_attributions'), ('customers'),
    ('delivery_records'), ('featured_sections'), ('flash_sales'), ('inquiries'),
    ('installation_assignments'), ('installation_bookings'), ('instalment_payments'), ('instalment_plans'),
    ('inventory'), ('launch_audit_logs'), ('launch_notification_jobs'),
    ('notifications'), ('order_items'), ('orders'), ('payment_transactions'),
    ('payment_verification_audit'), ('paystack_webhook_events'),
    ('pricing_rate_audit_logs'), ('product_categories'), ('product_change_requests'),
    ('products'), ('profiles'), ('refund_requests'), ('reviews'),
    ('role_permissions'), ('saved_addresses'), ('solar_packages'),
    ('staff_referral_codes'), ('store_settings')
) as t(table_name)
left join pg_tables pt
  on pt.schemaname = 'public' and pt.tablename = t.table_name
left join pg_class c
  on c.relname = t.table_name
  and c.relnamespace = 'public'::regnamespace
order by t.table_name;

-- 2. Referral, Launch, Settings, Gallery & Dispatch Columns Check
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name in (
    'profiles', 'customers', 'customer_registration_attributions',
    'staff_referral_codes', 'customer_referral_codes', 'product_change_requests',
    'pricing_rate_audit_logs', 'launch_audit_logs', 'store_settings',
    'products', 'solar_packages', 'installation_assignments'
  )
order by table_name, ordinal_position;

-- 3. Foreign Keys & Delete Actions (Verify ON DELETE SET NULL = 'n' on history tables)
select
  con.conrelid::regclass::text as table_name,
  con.conname as constraint_name,
  a.attname as column_name,
  con.confrelid::regclass::text as referenced_table,
  case con.confdeltype
    when 'a' then 'NO ACTION'
    when 'r' then 'RESTRICT'
    when 'c' then 'CASCADE'
    when 'n' then 'SET NULL'
    when 'd' then 'SET DEFAULT'
  end as on_delete_action
from pg_constraint con
join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey)
where con.contype = 'f'
  and con.conrelid::regclass::text in (
    'staff_referral_codes', 'customer_referral_codes',
    'customer_registration_attributions', 'product_change_requests'
  )
order by table_name, constraint_name;

-- 4. Unique & Check Constraints + Indexes
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in (
    'staff_referral_codes', 'customer_referral_codes',
    'customer_registration_attributions', 'product_change_requests'
  )
order by tablename, indexname;

-- 5. RLS Policies on Referral & Approval Tables
select tablename, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in (
    'staff_referral_codes', 'customer_referral_codes',
    'customer_registration_attributions', 'product_change_requests',
    'pricing_rate_audit_logs'
  )
order by tablename, policyname;

-- 6. Generator & Guard Functions
select p.proname as function_name, pg_get_function_identity_arguments(p.oid) as args
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'generate_offnot_referral_code',
    'generate_offnot_customer_referral_code',
    'provision_customer_referral_code_for_profile',
    'guard_attribution_immutability',
    'guard_single_valid_customer_attribution',
    'guard_profile_sensitive_columns',
    'guard_customer_sensitive_columns',
    'current_profile_id',
    'is_super_admin',
    'is_manager_or_above',
    'is_sales_or_above',
    'can_staff_view_registration_reports',
    'process_verified_paystack_payment',
    'reserve_product_inventory'
  )
order by p.proname;

-- 7. Triggers on Referral / Profile / Attribution Tables
select event_object_table as table_name, trigger_name, event_manipulation, action_timing
from information_schema.triggers
where trigger_schema = 'public'
  and event_object_table in (
    'profiles', 'customers', 'staff_referral_codes',
    'customer_referral_codes', 'customer_registration_attributions',
    'product_change_requests'
  )
order by event_object_table, trigger_name;

-- 8. Realtime Publication Membership
select tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
order by tablename;

-- 9. Grants on Referral & Approval Tables
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in (
    'staff_referral_codes', 'customer_referral_codes',
    'customer_registration_attributions', 'product_change_requests',
    'customer_activation_tokens'
  )
order by table_name, grantee, privilege_type;

-- 10. Row Counts Check (Non-Destructive Verification)
select 'admin_users' as table_name, count(*) as row_count from public.admin_users
union all select 'profiles', count(*) from public.profiles
union all select 'customers', count(*) from public.customers
union all select 'orders', count(*) from public.orders
union all select 'products', count(*) from public.products;
