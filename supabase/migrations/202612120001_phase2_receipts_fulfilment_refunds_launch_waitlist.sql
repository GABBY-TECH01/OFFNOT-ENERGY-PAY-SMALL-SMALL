-- ============================================================================
-- OFFNOT ENERGY — Phase 2 Migration:
--   • Branch-specific collection & fulfilment separation (Pickup/Delivery/Install)
--   • 1-Year Instalments (1–12 Months & 1–52 Weeks) + per-item configs
--   • Verifier identity privacy on public receipts (OFFNOT ENERGY)
--   • Refund reasons & policy summary
--   • Pre-Launch Waitlist, Scheduled/One-Click Store Launch & Notification Jobs
-- Preserves all existing profiles, products, packages, orders, and payments.
-- ============================================================================

-- 1. PROFILES: Waitlist lifecycle + bulk launch notification tracking
alter table if exists public.profiles
  add column if not exists waitlist_status text not null default 'ACTIVE'
    check (waitlist_status in ('WAITLIST', 'ACTIVE')),
  add column if not exists waitlist_joined_at timestamptz,
  add column if not exists launch_notified_at timestamptz,
  add column if not exists launch_sms_status text,
  add column if not exists launch_email_status text;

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

drop trigger if exists trg_guard_profile_columns on public.profiles;
create trigger trg_guard_profile_columns
before update on public.profiles
for each row execute function public.guard_profile_sensitive_columns();

-- 2. PRODUCTS & SOLAR PACKAGES: Installation requirement & 1–12m / 1–52w configs
alter table if exists public.products
  add column if not exists requires_installation boolean not null default false,
  add column if not exists instalment_config jsonb not null default '{}'::jsonb;

alter table if exists public.solar_packages
  add column if not exists requires_installation boolean not null default true,
  add column if not exists instalment_config jsonb not null default '{}'::jsonb;

-- Ensure any legacy duration checks on orders / instalment_plans allow 1..12 months & 1..52 weeks
do $$
declare
  v_con record;
begin
  for v_con in
    select conname, conrelid::regclass as tbl
    from pg_constraint
    where conrelid in ('public.orders'::regclass, 'public.instalment_plans'::regclass)
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%duration_months%'
  loop
    execute format('alter table %s drop constraint if exists %I', v_con.tbl, v_con.conname);
  end loop;
end $$;

alter table if exists public.orders
  add constraint chk_orders_duration_months check (duration_months between 1 and 12);

alter table if exists public.instalment_plans
  add constraint chk_plans_duration_months check (duration_months between 1 and 12);

-- 3. ORDERS: Fulfilment workflow, branch collection details, receipt tracking & verification status
alter table if exists public.orders
  add column if not exists fulfilment_type text not null default 'DELIVERY'
    check (fulfilment_type in ('BRANCH_PICKUP', 'DELIVERY', 'INSTALLATION')),
  add column if not exists requires_installation boolean not null default false,
  add column if not exists collection_branch_id text,
  add column if not exists collection_branch_name text,
  add column if not exists collection_branch_phone text,
  add column if not exists collection_branch_address text,
  add column if not exists preferred_fulfilment_date text,
  add column if not exists site_survey_notes text,
  add column if not exists primary_receipt_number text,
  add column if not exists payment_verification_status text not null default 'PENDING'
    check (payment_verification_status in ('PENDING', 'PARTIALLY_VERIFIED', 'VERIFIED', 'FAILED'));

-- Non-destructive backfill for existing orders
update public.orders
set
  requires_installation = (order_type = 'package_order' or coalesce(installation_fee_ngn, 0) > 0),
  fulfilment_type = case
    when order_type = 'package_order' or coalesce(installation_fee_ngn, 0) > 0 then 'INSTALLATION'
    when coalesce(delivery_fee_ngn, 0) = 0 and coalesce(delivery_branch, '') <> '' then 'BRANCH_PICKUP'
    else 'DELIVERY'
  end,
  payment_verification_status = case
    when payment_status = 'FULLY_PAID' then 'VERIFIED'
    when payment_status = 'PARTIALLY_PAID' or coalesce(amount_paid_ngn, 0) > 0 then 'PARTIALLY_VERIFIED'
    else 'PENDING'
  end,
  collection_branch_name = case
    when lower(coalesce(delivery_branch, '')) like '%dalute%' then 'OFFNOT ENERGY — DALUTE BRANCH'
    when lower(coalesce(delivery_branch, '')) like '%dugbe%' then 'OFFNOT ENERGY — DUGBE BRANCH'
    else coalesce(collection_branch_name, delivery_branch)
  end,
  collection_branch_phone = case
    when lower(coalesce(delivery_branch, '')) like '%dalute%' then '08087928125'
    when lower(coalesce(delivery_branch, '')) like '%dugbe%' then '07064159047'
    else collection_branch_phone
  end,
  collection_branch_address = case
    when lower(coalesce(delivery_branch, '')) like '%dalute%' then 'Inside Tipper Garage, Dalute Road, Ibadan'
    when lower(coalesce(delivery_branch, '')) like '%dugbe%' then 'Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan'
    else collection_branch_address
  end
where collection_branch_name is null or fulfilment_type = 'DELIVERY';

-- Lift 4-month cap to 1 Year (1–12 Months & 1–52 Weeks)
create or replace function public.enforce_new_order_instalment_rules()
returns trigger
language plpgsql
as $$
begin
  if coalesce(new.is_legacy_migrated, false) = false then
    if new.duration_months < 1 or new.duration_months > 12 then
      raise exception 'Instalment duration cannot exceed 12 months / 1 year (received % months).', new.duration_months;
    end if;

    if tg_table_name = 'orders' then
      if new.payment_frequency not in ('full', 'monthly', 'weekly') then
        raise exception 'Unsupported payment frequency %.', new.payment_frequency;
      end if;

      if new.payment_frequency = 'weekly' and coalesce(new.duration_count, 1) > 52 then
        raise exception 'Weekly instalment duration cannot exceed 52 weeks (1 year maximum).';
      end if;

      if new.payment_frequency = 'monthly' and coalesce(new.duration_count, new.duration_months) > 12 then
        raise exception 'Monthly instalment duration cannot exceed 12 months (1 year maximum).';
      end if;
    end if;
  end if;
  return new;
end;
$$;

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
);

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

-- 4. INTERNAL VERIFIER PRIVACY AUDIT (never readable by customers; masks customer-facing receipts)
create table if not exists public.payment_verification_audit (
  id uuid primary key default gen_random_uuid(),
  payment_id text not null references public.payment_transactions(id) on delete cascade,
  order_id text not null references public.orders(id) on delete cascade,
  decision text not null check (decision in ('VERIFIED', 'FAILED')),
  staff_profile_id uuid references public.profiles(id) on delete set null,
  staff_email text not null,
  staff_role text not null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

alter table public.payment_verification_audit enable row level security;

drop policy if exists "pva_management_select" on public.payment_verification_audit;
create policy "pva_management_select" on public.payment_verification_audit
for select to authenticated
using (public.is_manager_or_above() or public.is_super_admin());

drop policy if exists "pva_management_insert" on public.payment_verification_audit;
create policy "pva_management_insert" on public.payment_verification_audit
for insert to authenticated
with check (public.is_manager_or_above() or public.is_super_admin());

-- Mask any historical staff personal emails on customer-visible payment_transactions.verified_by
update public.payment_transactions
set verified_by = 'OFFNOT ENERGY'
where verified_by like '%@%';

-- Update Paystack processor RPC to record OFFNOT ENERGY as verifier & update payment_verification_status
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
    'OFFNOT ENERGY', now(), p_gateway_payload, 'Gateway-verified Paystack payment'
  )
  on conflict (reference) do update
    set paystack_transaction_id = excluded.paystack_transaction_id,
        channel = excluded.channel,
        gateway_status = 'success',
        status = 'VERIFIED',
        verified_by = 'OFFNOT ENERGY',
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
      payment_verification_status = case when v_fully_paid then 'VERIFIED' else 'PARTIALLY_VERIFIED' end,
      primary_receipt_number = coalesce(primary_receipt_number, v_receipt),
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
      when v_fully_paid then 'Payment Verified by OFFNOT ENERGY. Your order ' || v_order.order_number || ' is now 100% paid and ready for fulfilment.'
      else 'Payment Verified by OFFNOT ENERGY (' || v_receipt || '). Remaining balance on order ' || v_order.order_number || ': ₦' || trim(to_char(v_new_outstanding, 'FM999,999,999,990')) || '.'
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

-- 5. STORE SETTINGS: Official Branches, Launch Control & Refund Config
alter table if exists public.store_settings
  add column if not exists store_status text not null default 'PRE-LAUNCH'
    check (store_status in ('PRE-LAUNCH', 'LIVE', 'PAUSED')),
  add column if not exists scheduled_launch_date text not null default '2026-12-20',
  add column if not exists scheduled_launch_time text not null default '09:00',
  add column if not exists scheduled_launch_enabled boolean not null default false,
  add column if not exists launch_announcement text not null default 'Welcome to the official OFFNOT ENERGY Online Store! Shop solar packages, inverters, batteries, and flexible 1-year Pay-Small plans.',
  add column if not exists published_at timestamptz,
  add column if not exists published_by text,
  add column if not exists refund_reasons jsonb not null default '["Faulty or damaged product on delivery", "Incorrect item or specification supplied", "Order undelivered past agreed timeline", "Unapproved double payment / billing error", "Customer cancellation prior to dispatch"]'::jsonb,
  add column if not exists refund_policy_summary text not null default 'Under Nigerian consumer protection standards (FCCPC), faulty, damaged, wrong, or undelivered items qualify for full review and refund or replacement. Requests require management verification before payout and never exceed verified amount paid.';

-- Update branches and maxAllowedMonths = 12 safely on storeConfig
update public.store_settings
set
  allowed_durations = array[1,2,3,4,5,6,7,8,9,10,11,12]::integer[],
  branches = jsonb_build_array(
    jsonb_build_object(
      'id', 'branch-dugbe',
      'name', 'OFFNOT ENERGY — DUGBE BRANCH',
      'label', 'Head Office · Dugbe Branch',
      'address', 'Opposite Sweetco, Dugbe, Iyaganku Road, Ibadan',
      'phone', '07064159047',
      'hours', 'Mon–Sat: 8:00 AM – 6:00 PM',
      'isHeadOffice', true,
      'lat', 7.3865,
      'lng', 3.8768
    ),
    jsonb_build_object(
      'id', 'branch-dalute',
      'name', 'OFFNOT ENERGY — DALUTE BRANCH',
      'label', 'Branch 2 · Dalute Branch',
      'address', 'Inside Tipper Garage, Dalute Road, Ibadan',
      'phone', '08087928125',
      'hours', 'Mon–Sat: 8:00 AM – 6:00 PM',
      'isHeadOffice', false,
      'lat', 7.4241,
      'lng', 3.8895
    )
  )
where id = 'storeConfig';

-- 6. LAUNCH AUDIT LOGS & NOTIFICATION JOBS (Management-only RLS)
create table if not exists public.launch_audit_logs (
  id uuid primary key default gen_random_uuid(),
  action text not null,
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
  actor_email text not null,
  actor_role text not null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

alter table public.launch_audit_logs enable row level security;

drop policy if exists "launch_audit_management_all" on public.launch_audit_logs;
create policy "launch_audit_management_all" on public.launch_audit_logs
for all to authenticated
using (public.is_manager_or_above() or public.is_super_admin())
with check (public.is_manager_or_above() or public.is_super_admin());

create table if not exists public.launch_notification_jobs (
  id uuid primary key default gen_random_uuid(),
  campaign_key text not null,
  user_id uuid references public.profiles(id) on delete cascade,
  recipient_name text not null default '',
  recipient_email text not null default '',
  recipient_phone text not null default '',
  channel text not null check (channel in ('email', 'sms')),
  status text not null default 'QUEUED' check (status in ('QUEUED', 'SENT', 'FAILED', 'SKIPPED')),
  provider text not null default '',
  error_message text not null default '',
  attempts integer not null default 0,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_key, user_id, channel)
);

create index if not exists idx_launch_jobs_status on public.launch_notification_jobs (status, created_at desc);

alter table public.launch_notification_jobs enable row level security;

drop policy if exists "launch_jobs_management_all" on public.launch_notification_jobs;
create policy "launch_jobs_management_all" on public.launch_notification_jobs
for all to authenticated
using (public.is_manager_or_above() or public.is_super_admin())
with check (public.is_manager_or_above() or public.is_super_admin());

-- Reload PostgREST schema cache cleanly
notify pgrst, 'reload schema';
