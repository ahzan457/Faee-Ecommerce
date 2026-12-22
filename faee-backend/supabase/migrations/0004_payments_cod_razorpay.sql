-- ============================================================================
-- FAEE · Migration 0004 · Order Management & Payment Gateway (Razorpay + COD)
-- Purpose: extend the orders system into a full payment gateway:
--   * hybrid payments  — payment_method ('COD' | 'RAZORPAY'):
--       COD               → order placed instantly, payment_status 'pending'
--       RAZORPAY          → order finalized ONLY after server-side
--                           HMAC-SHA256 signature verification
--   * separated state  — payment_status ('pending'|'paid'|'failed') is kept
--       apart from order_status ('processing'|'shipped'|'delivered'|'cancelled')
--   * human tracking   — public order_number (FAEE-MMYY-XXXXXXXX) for the
--       /api/orders/track/:order_number endpoint
--   * Razorpay ledger  — razorpay_order_id / razorpay_payment_id /
--       razorpay_signature columns (uniqueness ⇒ replay-proof double charges)
--   * immovable price authority — every RPC re-locks and re-prices the bag
--       from public.products inside ONE transaction; client totals are never
--       read, let alone trusted
-- Money is written exclusively by create_cod_order() / finalize_razorpay_order().
-- Apply with:  Supabase → SQL Editor → paste & Run     (or supabase db push)
-- Idempotent: safe to re-run.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1 · order_number generator — unambiguous uppercase hex suffix, collision
--     checked against the live table (10 attempts, then fail loudly).
-- ----------------------------------------------------------------------------
create or replace function public.faee_generate_order_number()
returns text
language plpgsql
as $$
declare
  v_candidate text;
  v_attempt   integer;
begin
  for v_attempt in 1..10 loop
    v_candidate := 'FAEE-' || to_char(now(), 'MMYY') || '-'
                        || upper(encode(gen_random_bytes(4), 'hex'));
    if not exists (
      select 1 from public.orders o where o.order_number = v_candidate
    ) then
      return v_candidate;
    end if;
  end loop;
  raise exception 'order_number_generation_failed';
end;
$$;

-- ----------------------------------------------------------------------------
-- 2 · shared pricer — walks the requested bag, resolves every product from
--     public.products (optionally SELECT … FOR UPDATE inside the caller's
--     transaction: no overselling), computes the subtotal from AUTHORITATIVE
--     prices and returns the immutable line snapshots.
--     Business exceptions use well-known message prefixes:
--       'order_must_contain_1_to_30_items', 'quantity_out_of_range',
--       'product_not_available:<id>', 'insufficient_stock:<name>:<stock>'
-- ----------------------------------------------------------------------------
create or replace function public.faee_price_lines(
  p_items jsonb,
  p_lock  boolean
)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_item     jsonb;
  v_prod     record;
  v_qty      integer;
  v_subtotal numeric(10,2) := 0;
  v_lines    jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then
    raise exception 'order_must_contain_1_to_30_items';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'quantity')::integer, 0);
    if v_qty < 1 or v_qty > 20 then
      raise exception 'quantity_out_of_range';
    end if;

    if p_lock then
      select p.id, p.sku, p.name, p.price, p.stock, p.image_url
        into v_prod
        from public.products p
       where p.id  = (v_item->>'product_id')::uuid
         and p.is_active
         for update;                          -- row lock: no oversell
    else
      select p.id, p.sku, p.name, p.price, p.stock, p.image_url
        into v_prod
        from public.products p
       where p.id  = (v_item->>'product_id')::uuid
         and p.is_active;
    end if;

    if not found then
      raise exception 'product_not_available:%', v_item->>'product_id';
    end if;

    if p_lock and v_prod.stock < v_qty then
      raise exception 'insufficient_stock:%:%', v_prod.name, v_prod.stock;
    end if;

    v_subtotal := v_subtotal + (v_prod.price * v_qty);
    v_lines := v_lines || jsonb_build_object(
      'product_id',   v_prod.id,
      'sku',          v_prod.sku,
      'product_name', v_prod.name,
      'image_url',    v_prod.image_url,
      'unit_price',   v_prod.price,
      'quantity',     v_qty
    );
  end loop;

  return jsonb_build_object('lines', v_lines, 'subtotal', v_subtotal);
end;
$$;

-- ----------------------------------------------------------------------------
-- 3 · new payment columns on orders (added null-safe, backfilled below)
-- ----------------------------------------------------------------------------
alter table public.orders add column if not exists order_number        text;
alter table public.orders add column if not exists payment_method      text;
alter table public.orders add column if not exists payment_status      text;
alter table public.orders add column if not exists order_status        text;
alter table public.orders add column if not exists total_amount        numeric(10,2);
alter table public.orders add column if not exists razorpay_order_id    text;
alter table public.orders add column if not exists razorpay_payment_id  text;
alter table public.orders add column if not exists razorpay_signature   text;
alter table public.orders add column if not exists updated_at
  timestamptz not null default now();

-- ----------------------------------------------------------------------------
-- 4 · backfill legacy rows (idempotent)
-- ----------------------------------------------------------------------------
update public.orders
   set order_number = coalesce(
         order_number,
         'FAEE-' || to_char(created_at, 'MMYY') || '-' || upper(substr(md5(id::text || created_at::text), 1, 8))
       )
 where order_number is null;

update public.orders
   set payment_method = case when status = 'paid' then 'RAZORPAY' else 'COD' end,
       payment_status = case when status = 'paid' then 'paid' else 'pending' end
 where payment_method is null or payment_status is null;

update public.orders
   set order_status = case status
         when 'shipped'   then 'shipped'
         when 'delivered' then 'delivered'
         when 'cancelled' then 'cancelled'
         else 'processing'
       end
 where order_status is null;

update public.orders
   set total_amount = subtotal + shipping_fee
 where total_amount is null;

-- ----------------------------------------------------------------------------
-- 5 · make the state explicit: NOT NULL + CHECK constraints (if missing)
-- ----------------------------------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_payment_method_check') then
    alter table public.orders add constraint orders_payment_method_check
      check (payment_method in ('COD','RAZORPAY'));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_payment_status_check') then
    alter table public.orders add constraint orders_payment_status_check
      check (payment_status in ('pending','paid','failed'));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_order_status_check') then
    alter table public.orders add constraint orders_order_status_check
      check (order_status in ('processing','shipped','delivered','cancelled'));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_total_amount_matches') then
    alter table public.orders add constraint orders_total_amount_matches
      check (total_amount = subtotal + shipping_fee);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_order_number_format') then
    alter table public.orders add constraint orders_order_number_format
      check (order_number ~ '^FAEE-[0-9]{4}-[A-F0-9]{8}$');
  end if;
end $$;

alter table public.orders alter column order_number    set not null;
alter table public.orders alter column payment_method  set not null;
alter table public.orders alter column payment_status  set not null;
alter table public.orders alter column order_status    set not null;
alter table public.orders alter column total_amount    set not null;

-- ----------------------------------------------------------------------------
-- 6 · replay-proof identifiers + lookup indexes
-- ----------------------------------------------------------------------------
create unique index if not exists ux_orders_order_number
  on public.orders (order_number);
create unique index if not exists ux_orders_razorpay_order
  on public.orders (razorpay_order_id) where razorpay_order_id is not null;
create unique index if not exists ux_orders_razorpay_payment
  on public.orders (razorpay_payment_id) where razorpay_payment_id is not null;
create index if not exists idx_orders_payment_state
  on public.orders (payment_status, order_status, placed_at desc);

-- ----------------------------------------------------------------------------
-- 7 · sync trigger — derives the legacy combined `status` column and the
--     `total_amount` mirror on every write, so both stay honest forever.
-- ----------------------------------------------------------------------------
create or replace function public.faee_orders_sync_columns()
returns trigger
language plpgsql
as $$
begin
  new.total_amount := new.subtotal + new.shipping_fee;

  new.status := case
    when new.order_status = 'cancelled'                  then 'cancelled'
    when new.order_status in ('shipped','delivered')     then new.order_status
    when new.payment_status = 'paid'                     then 'paid'
    else 'pending'
  end;

  return new;
end;
$$;

drop trigger if exists trg_orders_sync_columns on public.orders;
create trigger trg_orders_sync_columns
  before insert or update on public.orders
  for each row execute function faee_orders_sync_columns();

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- 8 · quote_order() — read-only price quote for the payment step.
--     No locks, no writes: creates the Razorpay order for the true checkout
--     amount; create_cod/finalize re-lock and re-price afterwards anyway.
--     (subtotal lives at [0] — jsonb scalar in Postgres terms)
-- ----------------------------------------------------------------------------
create or replace function public.quote_order(
  p_items jsonb
)
returns json
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_priced   jsonb;
  v_subtotal numeric(10,2);
  v_fee      numeric(10,2);
begin
  v_priced   := public.faee_price_lines(p_items, false);
  v_subtotal := (v_priced->>'subtotal')::numeric(10,2);
  /* Complimentary shipping on FAEE orders of AED 500 or more */
  v_fee      := case when v_subtotal >= 500.00 then 0.00 else 40.00 end;

  return json_build_object(
    'lines',         v_priced->'lines',
    'subtotal',      v_subtotal,
    'shipping_fee',  v_fee,
    'total_amount',  v_subtotal + v_fee,
    'currency',      'AED'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 9 · create_cod_order() — full atomic COD checkout:
--     lock bags → price from DB → insert order (payment_method 'COD',
--     payment_status 'pending', order_status 'processing') → snapshot lines
--     → decrement stock → clear the bag.
-- ----------------------------------------------------------------------------
create or replace function public.create_cod_order(
  p_user_id   uuid,
  p_items     jsonb,
  p_customer  jsonb,
  p_shipping  jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_priced        jsonb;
  v_lines         jsonb;
  v_item          jsonb;
  v_subtotal      numeric(10,2);
  v_fee           numeric(10,2);
  v_total         numeric(10,2);
  v_order_id      uuid;
  v_order_number  text;
begin
  if p_customer is null or jsonb_typeof(p_customer) <> 'object'
     or coalesce(p_customer->>'full_name','') = ''
     or coalesce(p_customer->>'email','') = '' then
    raise exception 'customer_details_required';
  end if;

  if p_shipping is null or jsonb_typeof(p_shipping) <> 'object'
     or coalesce(p_shipping->>'phone','') = ''
     or coalesce(p_shipping->>'address_line_1','') = ''
     or coalesce(p_shipping->>'city','') = ''
     or coalesce(p_shipping->>'country','') = '' then
    raise exception 'shipping_details_required';
  end if;

  v_priced       := public.faee_price_lines(p_items, true);
  v_lines        := v_priced->'lines';
  v_subtotal     := (v_priced->>'subtotal')::numeric(10,2);
  v_fee          := case when v_subtotal >= 500.00 then 0.00 else 40.00 end;
  v_total        := v_subtotal + v_fee;
  v_order_number := public.faee_generate_order_number();

  insert into public.orders (
    user_id, order_number, payment_method, payment_status, order_status,
    subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address
  ) values (
    p_user_id, v_order_number, 'COD', 'pending', 'processing',
    v_subtotal, v_fee, v_subtotal + v_fee, 'AED',
    p_customer->>'full_name',
    (p_customer->>'email')::citext,
    p_shipping
  )
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(v_lines) loop
    insert into public.order_items (
      order_id, product_id, product_name, image_url, unit_price, quantity, line_total
    ) values (
      v_order_id,
      (v_item->>'product_id')::uuid,
      v_item->>'product_name',
      v_item->>'image_url',
      (v_item->>'unit_price')::numeric(10,2),
      (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric(10,2) * (v_item->>'quantity')::integer
    );

    update public.products
       set stock = stock - (v_item->>'quantity')::integer
     where id = (v_item->>'product_id')::uuid;
  end loop;

  delete from public.cart_items where user_id = p_user_id;

  return json_build_object(
    'order_id',       v_order_id,
    'order_number',   v_order_number,
    'payment_method', 'COD',
    'payment_status', 'pending',
    'order_status',   'processing',
    'subtotal',       v_subtotal,
    'shipping_fee',   v_fee,
    'total_amount',   v_total,
    'currency',       'AED'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 10 · finalize_razorpay_order() — the ONLY door for a Razorpay order.
--      The API has already (a) verified the HMAC-SHA256 signature against
--      RAZORPAY_KEY_SECRET and (b) fetched the authoritative amount from
--      Razorpay's API; this function is the last line of defence:
--        · re-locks the bag and re-prices from public.products
--        · REFUSES unless the DB total equals the Razorpay amount
--          (message prefix 'amount_mismatch' → HTTP 409)
--        · inserts the order payment_method 'RAZORPAY',
--          payment_status 'paid', order_status 'processing',
--          storing razorpay_order_id / payment_id / signature
--        · unique razorpay_order_id replay-proofs double finalization
-- ----------------------------------------------------------------------------
create or replace function public.finalize_razorpay_order(
  p_user_id              uuid,
  p_items                jsonb,
  p_customer             jsonb,
  p_shipping             jsonb,
  p_razorpay_order_id    text,
  p_razorpay_payment_id  text,
  p_razorpay_signature   text,
  p_expected_amount      numeric
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_priced       jsonb;
  v_lines        jsonb;
  v_item         jsonb;
  v_subtotal     numeric(10,2);
  v_fee          numeric(10,2);
  v_total        numeric(10,2);
  v_order_id     uuid;
  v_order_number text;
begin
  if p_razorpay_order_id is null or char_length(p_razorpay_order_id) = 0
     or p_razorpay_payment_id is null or char_length(p_razorpay_payment_id) = 0
     or p_razorpay_signature is null or char_length(p_razorpay_signature) = 0 then
    raise exception 'razorpay_proof_required';
  end if;

  v_priced   := public.faee_price_lines(p_items, true);
  v_lines    := v_priced->'lines';
  v_subtotal := (v_priced->>'subtotal')::numeric(10,2);
  v_fee      := case when v_subtotal >= 500.00 then 0.00 else 40.00 end;
  v_total    := v_subtotal + v_fee;

  if p_expected_amount is null
     or abs(v_total - p_expected_amount) > 0.01 then
    raise exception 'amount_mismatch:%:%', v_total, p_expected_amount;
  end if;

  v_order_number := public.faee_generate_order_number();

  insert into public.orders (
    user_id, order_number, payment_method, payment_status, order_status,
    subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address,
    razorpay_order_id, razorpay_payment_id, razorpay_signature
  ) values (
    p_user_id, v_order_number, 'RAZORPAY', 'paid', 'processing',
    v_subtotal, v_fee, v_subtotal + v_fee, 'AED',
    p_customer->>'full_name',
    (p_customer->>'email')::citext,
    p_shipping,
    p_razorpay_order_id, p_razorpay_payment_id, p_razorpay_signature
  )
  returning id into v_order_id;

  for v_item in select * from jsonb_array_elements(v_lines) loop
    insert into public.order_items (
      order_id, product_id, product_name, image_url, unit_price, quantity, line_total
    ) values (
      v_order_id,
      (v_item->>'product_id')::uuid,
      v_item->>'product_name',
      v_item->>'image_url',
      (v_item->>'unit_price')::numeric(10,2),
      (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric(10,2) * (v_item->>'quantity')::integer
    );

    update public.products
       set stock = stock - (v_item->>'quantity')::integer
     where id = (v_item->>'product_id')::uuid;
  end loop;

  delete from public.cart_items where user_id = p_user_id;

  return json_build_object(
    'order_id',           v_order_id,
    'order_number',       v_order_number,
    'payment_method',     'RAZORPAY',
    'payment_status',     'paid',
    'order_status',       'processing',
    'subtotal',           v_subtotal,
    'shipping_fee',       v_fee,
    'total_amount',       v_total,
    'currency',           'AED',
    'razorpay_order_id',  p_razorpay_order_id,
    'razorpay_payment_id', p_razorpay_payment_id
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 11 · place_order() → compatibility wrapper (legacy callers become COD)
-- ----------------------------------------------------------------------------
create or replace function public.place_order(
  p_user_id   uuid,
  p_items     jsonb,
  p_customer  jsonb,
  p_shipping  jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.create_cod_order(p_user_id, p_items, p_customer, p_shipping);
end;
$$;

-- ----------------------------------------------------------------------------
-- 12 · RLS stays airtight: zero public policies; the audited API (service
--      role) remains the sole writer and reader.
-- ----------------------------------------------------------------------------
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;

revoke all on all tables in schema public from anon, authenticated cascade;
