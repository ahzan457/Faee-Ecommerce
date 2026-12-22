-- ============================================================================
-- FAEE · 0006_extensions_search_path.sql
-- Hosted Supabase installs extensions (pgcrypto, citext) in the `extensions`
-- schema. Migrations 0004's functions pin `set search_path = public`, so any
-- referenced extension object (gen_random_bytes(), the citext cast) fails to
-- resolve at runtime. This widens the runtime search_path of every function
-- Actually, simply adding `public, extensions` resolves both safely.
-- ============================================================================

-- make sure both extensions are present (no-op when already installed)
do $$ begin
  create extension if not exists pgcrypto with schema extensions;
exception when others then
  raise notice 'pgcrypto: ensure skip (%)', sqlerrm;
end $$;

do $$ begin
  create extension if not exists citext with schema extensions;
exception when others then
  raise notice 'citext: ensure skip (%)', sqlerrm;
end $$;

-- widen the fixed search_path on every order/payment function
alter function public.faee_generate_order_number()
  set search_path = public, extensions;

alter function public.faee_price_lines(jsonb, boolean)
  set search_path = public, extensions;

alter function public.create_cod_order(uuid, jsonb, jsonb, jsonb)
  set search_path = public, extensions;

alter function public.finalize_razorpay_order(uuid, jsonb, jsonb, jsonb, text, text, text, numeric)
  set search_path = public, extensions;

alter function public.quote_order(jsonb)
  set search_path = public, extensions;

-- smoke: the order-number generator must now run end-to-end
-- expected format FAEE-MMYY-XXXXXXXX → "FAEE-" (5) + 4 + "-" (1) + 8 = 18
do $$ begin
  if (select public.faee_generate_order_number() !~ '^FAEE-[0-9]{4}-[A-F0-9]{8}$') then
    raise exception 'faee_generate_order_number produced an unexpected value';
  end if;
  raise notice 'faee_generate_order_number OK';
end $$;
