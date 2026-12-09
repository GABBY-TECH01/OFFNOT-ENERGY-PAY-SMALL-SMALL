-- ============================================================================
-- OFFNOT ENERGY — Additive PostgreSQL Security, Grant & RLS Hardening (Part 4)
-- Idempotent migration: preserves all existing records, pricing, and orders.
-- Execute in Supabase SQL Editor after migrations 0001, 0002, and 0003.
-- ============================================================================

-- 1. Lock down SECURITY DEFINER payment verification RPC strictly to service_role
revoke all on function public.process_verified_paystack_payment(
  text, text, text, bigint, text, jsonb, integer
) from public, anon, authenticated;

grant execute on function public.process_verified_paystack_payment(
  text, text, text, bigint, text, jsonb, integer
) to service_role;

-- 2. Restrict inventory reservation RPC so anon callers cannot deplete stock,
--    and harden quantity bounds inside the function.
create or replace function public.reserve_product_inventory(
  p_product_id text,
  p_quantity integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stock integer;
begin
  if auth.uid() is null and auth.role() <> 'service_role' then
    raise exception 'Authentication required to reserve product inventory.';
  end if;

  if p_quantity is null or p_quantity <= 0 or p_quantity > 50 then
    return false;
  end if;

  select stock_quantity into v_stock
  from public.inventory
  where product_id = p_product_id
  for update;

  if not found or v_stock < p_quantity then
    return false;
  end if;

  update public.inventory
  set stock_quantity = stock_quantity - p_quantity,
      reserved_quantity = reserved_quantity + p_quantity,
      updated_at = now()
  where product_id = p_product_id;

  return true;
end;
$$;

revoke all on function public.reserve_product_inventory(text, integer) from public, anon;
grant execute on function public.reserve_product_inventory(text, integer) to authenticated, service_role;

-- 3. Lock down raw webhook event log & migration archive tables strictly to service_role
revoke all on table public.paystack_webhook_events from public, anon, authenticated;
grant all on table public.paystack_webhook_events to service_role;

do $$
begin
  if to_regclass('public.firebase_migration_archive') is not null then
    execute 'alter table public.firebase_migration_archive enable row level security';
    execute 'revoke all on table public.firebase_migration_archive from public, anon, authenticated';
    execute 'grant all on table public.firebase_migration_archive to service_role';
  end if;
end $$;

-- 4. Tighten guard_order_financial_integrity() trigger so customers CANNOT tamper
--    with order statuses, pricing subtotals, approval fields, refund approvals, or ownership.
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
    -- Immutable financial, ownership, pricing, and staff-only columns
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
       or new.payment_plan is distinct from old.payment_plan
       or new.payment_frequency is distinct from old.payment_frequency
       or new.duration_months is distinct from old.duration_months
       or new.monthly_instalment_ngn is distinct from old.monthly_instalment_ngn
       or new.initial_deposit_ngn is distinct from old.initial_deposit_ngn
       or new.delivery_authorized is distinct from old.delivery_authorized
       or new.override_applied is distinct from old.override_applied
       or new.override_by is distinct from old.override_by
       or new.override_reason is distinct from old.override_reason
       or new.approval_status is distinct from old.approval_status
       or new.approved_by is distinct from old.approved_by
       or new.is_legacy_migrated is distinct from old.is_legacy_migrated then
      raise exception 'Order pricing, ownership, and delivery release fields can only be modified by authorized staff or verified server webhooks.';
    end if;

    -- Payment status: customer may only mark UNPAID/PARTIALLY_PAID -> AWAITING_VERIFICATION on bank transfer submission
    if new.payment_status is distinct from old.payment_status then
      if not (
        new.payment_status = 'AWAITING_VERIFICATION'
        and old.payment_status in ('UNPAID', 'PARTIALLY_PAID')
      ) then
        raise exception 'Payment status can only be verified server-side or by Accounts staff.';
      end if;
    end if;

    -- Order status: customer may only cancel unpaid orders OR request refund on paid orders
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

    -- Refund fields: customer may only submit initial REQUESTED state bounded by amount_paid_ngn
    if new.refund_status is distinct from old.refund_status
       or new.refund_amount_ngn is distinct from old.refund_amount_ngn then
      if not (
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

  return new;
end;
$$;

-- 5. Enforce order ownership on customer bank transfer submissions
drop policy if exists "payment_tx_customer_bank_transfer_insert" on public.payment_transactions;
create policy "payment_tx_customer_bank_transfer_insert" on public.payment_transactions
for insert to authenticated
with check (
  (
    user_id = public.current_profile_id()
    and method = 'bank_transfer'
    and status = 'PENDING_VERIFICATION'
    and amount_ngn > 0
    and exists (
      select 1 from public.orders o
      where o.id = order_id
        and o.user_id = public.current_profile_id()
    )
  )
  or public.is_accounts_or_above()
);

-- 6. Validate inquiry payload lengths and enforce default NEW status at RLS level
drop policy if exists "inquiries_public_insert" on public.inquiries;
create policy "inquiries_public_insert" on public.inquiries
for insert to anon, authenticated
with check (
  status = 'NEW'
  and char_length(trim(name)) between 1 and 120
  and char_length(trim(message)) between 5 and 2000
  and char_length(trim(phone)) between 5 and 32
);

-- 7. Ensure audit_logs actor attribution matches authenticated staff member
drop policy if exists "audit_logs_staff_insert" on public.audit_logs;
create policy "audit_logs_staff_insert" on public.audit_logs
for insert to authenticated
with check (
  public.is_active_staff()
  and (actor_profile_id is null or actor_profile_id = public.current_profile_id())
);
