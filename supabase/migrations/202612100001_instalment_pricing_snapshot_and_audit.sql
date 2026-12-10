-- ============================================================================
-- OFFNOT ENERGY — Additive Instalment Pricing, Order Snapshot & Audit Log Migration
-- Preserves all existing customers, products, packages, orders, payments, and triggers.
-- ============================================================================

-- 1. Extend store_settings with configurable duration-based pricing percentages (default 0%)
alter table if exists public.store_settings
  add column if not exists instalment_pricing_config jsonb;

alter table if exists public.store_settings
  alter column default_initial_deposit_percent set default 0,
  alter column monthly_markup_percent set default 0,
  alter column grace_period_days set default 0;

-- Populate safe 0% duration-based pricing config where missing (never invents active fees)
update public.store_settings
set
  instalment_pricing_config = jsonb_build_object(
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
  ),
  default_initial_deposit_percent = 0,
  monthly_markup_percent = 0,
  grace_period_days = 0
where id = 'storeConfig'
  and instalment_pricing_config is null;

-- 2. Immutable Pricing Snapshot Columns on Orders and Instalment Plans
alter table if exists public.orders
  add column if not exists duration_count integer not null default 1 check (duration_count between 1 and 52),
  add column if not exists original_product_price_ngn bigint,
  add column if not exists approved_service_charge_percent numeric(6,2) not null default 0 check (approved_service_charge_percent >= 0),
  add column if not exists service_charge_ngn bigint not null default 0 check (service_charge_ngn >= 0),
  add column if not exists pricing_snapshot jsonb;

alter table if exists public.instalment_plans
  add column if not exists payment_frequency text not null default 'monthly' check (payment_frequency in ('monthly', 'weekly')),
  add column if not exists duration_count integer not null default 1 check (duration_count between 1 and 52),
  add column if not exists pricing_snapshot jsonb;

-- Backfill duration_count cleanly for existing rows without changing monetary totals
update public.orders
set duration_count = coalesce(nullif(duration_count, 0), duration_months, 1)
where duration_count is null or (payment_frequency = 'monthly' and duration_count <> duration_months and duration_months > 1 and duration_count = 1);

update public.instalment_plans
set duration_count = coalesce(nullif(duration_count, 0), duration_months, 1)
where duration_count is null or (duration_months > 1 and duration_count = 1);

-- 3. Pricing Rate Audit History Table (tracks admin actor, timestamp, old/new rates)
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

-- 4. Paystack Webhook Events Compatibility Columns (prevents duplicate webhook write mismatch)
alter table if exists public.paystack_webhook_events
  add column if not exists paystack_event_id text,
  add column if not exists signature_valid boolean not null default true;

create unique index if not exists idx_paystack_webhook_event_id
  on public.paystack_webhook_events (paystack_event_id)
  where paystack_event_id is not null;

-- 5. Update Instalment Constraint Trigger to Allow Weekly & Monthly Within Approved Max 4 Months
create or replace function public.enforce_new_order_instalment_rules()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.is_legacy_migrated, false) = false then
    if new.duration_months < 1 or new.duration_months > 4 then
      raise exception 'Instalment duration cannot exceed OFFNOT ENERGY approved 4-month maximum (received % months).', new.duration_months;
    end if;

    if tg_table_name = 'orders' then
      if new.payment_frequency not in ('full', 'monthly', 'weekly') then
        raise exception 'Unsupported payment frequency %.', new.payment_frequency;
      end if;

      if new.payment_frequency = 'weekly' and coalesce(new.duration_count, 1) > 16 then
        raise exception 'Weekly instalment duration cannot exceed 16 weeks (4-month maximum).';
      end if;

      if new.payment_frequency = 'monthly' and coalesce(new.duration_count, new.duration_months) > 4 then
        raise exception 'Monthly instalment duration cannot exceed 4 months.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- 6. Strengthen Financial Integrity Trigger to Protect Order Pricing Snapshots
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
    if new.amount_paid_ngn <> old.amount_paid_ngn
       or new.total_amount_ngn <> old.total_amount_ngn
       or new.outstanding_balance_ngn <> old.outstanding_balance_ngn
       or new.delivery_authorized <> old.delivery_authorized
       or new.override_applied <> old.override_applied
       or new.service_charge_ngn <> old.service_charge_ngn
       or new.approved_service_charge_percent <> old.approved_service_charge_percent
       or new.pricing_snapshot is distinct from old.pricing_snapshot
       or new.payment_plan <> old.payment_plan
       or new.payment_frequency <> old.payment_frequency
       or new.duration_months <> old.duration_months
       or new.duration_count <> old.duration_count then
      raise exception 'Order pricing snapshot, totals, and delivery release must be verified server-side.';
    end if;

    if new.order_status = 'CANCELLED' and (old.amount_paid_ngn > 0 or old.payment_status <> 'UNPAID') then
      raise exception 'Paid or pending verification orders cannot be cancelled by customer.';
    end if;
  end if;

  return new;
end;
$$;

-- 7. Update Paystack Payment Processor RPC (support up to 52 instalment periods + strict status copy)
create or replace function public.process_verified_paystack_payment(
  p_reference text,
  p_paystack_tx_id text,
  p_order_id text,
  p_amount_kobo bigint,
  p_channel text,
  p_gateway_payload jsonb,
  p_instalment_number integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_status text;
  v_existing_receipt text;
  v_order public.orders%rowtype;
  v_amount_ngn bigint;
  v_new_paid bigint;
  v_new_outstanding bigint;
  v_fully_paid boolean;
  v_receipt text;
  v_remaining_covered bigint;
  v_inst record;
  v_next_due date;
begin
  if p_amount_kobo <= 0 then
    raise exception 'Verified amount must be positive.';
  end if;
  v_amount_ngn := round(p_amount_kobo / 100.0);

  select status, receipt_number
  into v_existing_status, v_existing_receipt
  from public.payment_transactions
  where reference = p_reference
  for update;

  if v_existing_status = 'VERIFIED' then
    return jsonb_build_object(
      'idempotent', true,
      'receiptNumber', v_existing_receipt,
      'orderId', p_order_id
    );
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order % not found.', p_order_id;
  end if;

  v_receipt := coalesce(v_existing_receipt, 'RCP-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(p_reference), 1, 6)));

  insert into public.payment_transactions (
    receipt_number, reference, paystack_transaction_id, order_id, order_number, user_id,
    customer_name, customer_email, amount_ngn, amount_kobo, currency, method, channel,
    gateway_status, status, instalment_number, verified_by, verified_at, raw_gateway_payload, notes
  )
  values (
    v_receipt, p_reference, p_paystack_tx_id, v_order.id, v_order.order_number, v_order.user_id,
    v_order.customer_name, v_order.customer_email, v_amount_ngn, p_amount_kobo, 'NGN', 'paystack',
    coalesce(nullif(p_channel, ''), 'paystack'), 'success', 'VERIFIED',
    greatest(1, least(52, coalesce(p_instalment_number, 1))),
    'Paystack Server Verification', now(), p_gateway_payload, 'Server-verified Paystack payment'
  )
  on conflict (reference) do update
    set paystack_transaction_id = excluded.paystack_transaction_id,
        channel = excluded.channel,
        gateway_status = 'success',
        status = 'VERIFIED',
        verified_by = 'Paystack Server Verification',
        verified_at = now(),
        raw_gateway_payload = excluded.raw_gateway_payload,
        updated_at = now();

  v_new_paid := least(v_order.total_amount_ngn, v_order.amount_paid_ngn + v_amount_ngn);
  v_new_outstanding := greatest(0, v_order.total_amount_ngn - v_new_paid);
  v_fully_paid := (v_new_outstanding = 0);

  update public.orders
  set amount_paid_ngn = v_new_paid,
      outstanding_balance_ngn = v_new_outstanding,
      payment_status = case when v_fully_paid then 'FULLY_PAID' else 'PARTIALLY_PAID' end,
      order_status = case
        when v_fully_paid and order_status not in ('SCHEDULED_FOR_INSTALLATION', 'COMPLETED') then 'FULLY_PAID_AWAITING_DELIVERY'
        when not v_fully_paid then 'IN_INSTALMENT'
        else order_status
      end,
      delivery_authorized = case when v_fully_paid then true else delivery_authorized end,
      updated_at = now()
  where id = v_order.id;

  v_remaining_covered := v_new_paid;
  for v_inst in
    select * from public.instalment_payments
    where order_id = v_order.id
    order by instalment_number asc
    for update
  loop
    if v_remaining_covered >= v_inst.amount_due_ngn and v_inst.amount_due_ngn > 0 then
      v_remaining_covered := v_remaining_covered - v_inst.amount_due_ngn;
      update public.instalment_payments
      set amount_paid_ngn = v_inst.amount_due_ngn,
          status = 'PAID',
          paid_at = coalesce(paid_at, now()),
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
    elsif v_remaining_covered > 0 then
      update public.instalment_payments
      set amount_paid_ngn = v_remaining_covered,
          payment_reference = coalesce(payment_reference, p_reference)
      where id = v_inst.id;
      v_remaining_covered := 0;
    end if;
  end loop;

  select min(due_date) into v_next_due
  from public.instalment_payments
  where order_id = v_order.id and status <> 'PAID';

  update public.instalment_plans
  set amount_paid_ngn = v_new_paid,
      remaining_balance_ngn = v_new_outstanding,
      status = case when v_fully_paid then 'COMPLETED' else 'ACTIVE' end,
      next_due_date = case when v_fully_paid then null else v_next_due end
  where order_id = v_order.id;

  if v_fully_paid then
    update public.delivery_records
    set status = case when status = 'LOCKED_UNPAID' then 'READY_FOR_DISPATCH' else status end
    where order_id = v_order.id;

    update public.installation_bookings
    set status = case when status = 'LOCKED_UNPAID' then 'SCHEDULED' else status end
    where order_id = v_order.id;
  end if;

  if v_order.flash_sale_id is not null and v_order.flash_sale_id <> '' then
    update public.flash_sales
    set claimed_user_ids = case
          when v_order.user_id = any(claimed_user_ids) then claimed_user_ids
          else array_append(claimed_user_ids, v_order.user_id)
        end,
        claimed_count = case
          when v_order.user_id = any(claimed_user_ids) then claimed_count
          else least(max_buyers, claimed_count + 1)
        end,
        status = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then 'SOLD_OUT'
          else status
        end,
        is_active = case
          when (not (v_order.user_id = any(claimed_user_ids))) and claimed_count + 1 >= max_buyers then false
          else is_active
        end
    where id = v_order.flash_sale_id
      and is_active = true
      and status = 'ACTIVE';
  end if;

  update public.customers
  set total_spent_ngn = total_spent_ngn + v_amount_ngn
  where profile_id = v_order.user_id;

  insert into public.notifications (
    user_id, recipient_email, recipient_phone, type, title, message, channel, status, order_id
  )
  values (
    v_order.user_id,
    v_order.customer_email,
    v_order.customer_phone,
    case when v_fully_paid then 'FULL_PAYMENT_COMPLETED' else 'PAYMENT_VERIFIED' end,
    'Payment Confirmed (' || v_receipt || ')',
    case
      when v_fully_paid then 'Your Paystack payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Order ' || v_order.order_number || ' status is now PAYMENT COMPLETED — READY FOR FULFILMENT.'
      else 'Your Paystack instalment payment of ₦' || trim(to_char(v_amount_ngn, 'FM999,999,999,990')) || ' is verified. Order ' || v_order.order_number || ' status: AWAITING FULL PAYMENT. Remaining balance: ₦' || trim(to_char(v_new_outstanding, 'FM999,999,999,990')) || '. Delivery or installation begins after 100% completion.'
    end,
    'in_app',
    'LOGGED',
    v_order.id
  );

  return jsonb_build_object(
    'idempotent', false,
    'receiptNumber', v_receipt,
    'orderId', v_order.id,
    'amountPaidNgn', v_new_paid,
    'outstandingBalanceNgn', v_new_outstanding,
    'fullyPaid', v_fully_paid
  );
end;
$$;
