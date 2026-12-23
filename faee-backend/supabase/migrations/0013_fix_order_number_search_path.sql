-- ============================================================================
-- FAEE -- 0013_fix_order_number_search_path.sql
--
-- Hosted Supabase installs pgcrypto in the `extensions` schema.
-- faee_generate_order_number() calls gen_random_bytes(4), while the
-- order/payment RPCs pin `set search_path = public` (or have no search_path
-- at all), so checkout fails at runtime with:
--   ERROR 42883: function gen_random_bytes(integer) does not exist
--
-- 0006 attempted the same fix, but it never took effect on the live
-- database. This migration is idempotent and widens the fixed search_path
-- to `public, extensions` for every order/payment function.
-- ============================================================================

do $$
declare
  v_signature text;
begin
  foreach v_signature in array array[
    'public.faee_generate_order_number()',
    'public.faee_price_lines(jsonb, boolean)',
    'public.quote_order(jsonb)',
    'public.create_cod_order(uuid, jsonb, jsonb, jsonb)',
    'public.create_stripe_pending_order(uuid, jsonb, jsonb, jsonb)',
    'public.attach_stripe_session_id(uuid, text)',
    'public.cancel_stripe_pending_order(uuid)',
    'public.finalize_stripe_order(uuid, text, text)',
    'public.place_order(uuid, jsonb, jsonb, jsonb)'
  ] loop
    if to_regprocedure(v_signature) is not null then
      execute format('alter function %s set search_path = public, extensions', v_signature);
    end if;
  end loop;
end $$;

-- smoke: order-number generation must resolve gen_random_bytes() at runtime
-- expected format FAEE-MMYY-XXXXXXXX -> "FAEE-" (5) + 4 + "-" (1) + 8 = 18
do $$ begin
  if (select public.faee_generate_order_number() !~ '^FAEE-[0-9]{4}-[A-F0-9]{8}$') then
    raise exception 'faee_generate_order_number produced an unexpected value';
  end if;
  raise notice 'faee_generate_order_number OK';
end $$;
