-- OFFNOT ENERGY — ADDITIVE 5-CHARACTER REFERRAL CODE GENERATORS
-- Strictly additive & idempotent. Zero data loss:
-- - Does NOT modify, overwrite, or delete existing rows in staff_referral_codes or customer_referral_codes.
-- - Existing longer codes (e.g., OFF-SUP-87YC3, OFF-ADH-K7M2P, OFF-CUS-XXXXX) remain valid.
-- - Newly generated staff & customer referral codes use 5 unambiguous uppercase alphanumeric chars.

begin;

create or replace function public.generate_offnot_referral_code(p_role text)
returns text
language plpgsql
set search_path = public
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_candidate text := '';
  v_i integer;
begin
  loop
    v_candidate := '';
    for v_i in 1..5 loop
      v_candidate := v_candidate || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1);
    end loop;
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
  v_candidate text := '';
  v_i integer;
begin
  loop
    v_candidate := '';
    for v_i in 1..5 loop
      v_candidate := v_candidate || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::integer, 1);
    end loop;
    exit when not exists (
      select 1 from public.customer_referral_codes where upper(referral_code) = upper(v_candidate)
    ) and not exists (
      select 1 from public.staff_referral_codes where upper(referral_code) = upper(v_candidate)
    );
  end loop;

  return v_candidate;
end;
$$;

notify pgrst, 'reload schema';

commit;
