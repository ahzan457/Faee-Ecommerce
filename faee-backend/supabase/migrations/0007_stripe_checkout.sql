-- ============================================================================
-- FAEE · Migration 0007 · Stripe Checkout (AED) replaces Razorpay
-- ----------------------------------------------------------------------------
--   * payment_method becomes ('COD' | 'STRIPE'); legacy RAZORPAY rows are
--     migrated in place so order history never loses a paid order
--   * Stripe Checkout is a redirect flow:
--       1. create_stripe_pending_order() snapshots the bag and writes a
--          pending STRIPE order — stock is NOT decremented and the cart is
--          NOT cleared, so an abandoned payment never costs the shopper
--       2. the API opens a Stripe Checkout Session in AED
--       3. finalize_stripe_order() is called by the signed webhook or by the
--          return-page session lookup — it marks the order paid, decrements
--          stock and clears the cart exactly once (idempotent by order id)
--   * The browser still never supplies a price: every amount is written by
--     these functions from locked public.products rows.
-- Apply with:  node scripts/run-sql.js . supabase/migrations/0007_stripe_checkout.sql
-- Idempotent: safe to re-run.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1 · payment_method: RAZORPAY → STRIPE
-- ----------------------------------------------------------------------------
alter table public.orders drop constraint if exists orders_payment_method_check;

update public.orders
   set payment_method = 'STRIPE'
 where payment_method = 'RAZORPAY';

alter table public.orders
  add constraint orders_payment_method_check
  check (payment_method in ('COD','STRIPE'));

-- ----------------------------------------------------------------------------
-- 2 · Stripe ledger columns (session + payment intent, replay-proof unique)
-- ----------------------------------------------------------------------------
alter table public.orders add column if not exists stripe_session_id        text;
alter table public.orders add column if not exists stripe_payment_intent_id  text;

create unique index if not exists ux_orders_stripe_session
  on public.orders (stripe_session_id) where stripe_session_id is not null;
create unique index if not exists ux_orders_stripe_payment
  on public.orders (stripe_payment_intent_id) where stripe_payment_intent_id is not null;

-- ----------------------------------------------------------------------------
-- 3 · retire the Razorpay finalizer + ledger
-- ----------------------------------------------------------------------------
drop function if exists public.finalize_razorpay_order(uuid, jsonb, jsonb, jsonb, text, text, text, numeric);

drop index if exists public.ux_orders_razorpay_order;
drop index if exists public.ux_orders_razorpay_payment;

alter table public.orders drop column if exists razorpay_order_id;
alter table public.orders drop column if exists razorpay_payment_id;
alter table public.orders drop column if exists razorpay_signature;

-- ----------------------------------------------------------------------------
-- 4 · create_stripe_pending_order()
--     Locks and prices the bag from public.products, writes a pending STRIPE
--     order and its immutable line snapshots. Deliberately does NOT decrement
--     stock or clear the cart — that happens only after Stripe confirms money.
-- ----------------------------------------------------------------------------
create or replace function public.create_stripe_pending_order(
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
  v_fee          := case when v_subtotal >= 500.00 then 0.00 else 20.00 end;
  v_order_number := public.faee_generate_order_number();

  insert into public.orders (
    user_id, order_number, payment_method, payment_status, order_status,
    subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address
  ) values (
    p_user_id, v_order_number, 'STRIPE', 'pending', 'processing',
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
  end loop;

  return json_build_object(
    'order_id',       v_order_id,
    'order_number',   v_order_number,
    'payment_method', 'STRIPE',
    'payment_status', 'pending',
    'order_status',   'processing',
    'subtotal',       v_subtotal,
    'shipping_fee',   v_fee,
    'total_amount',   v_subtotal + v_fee,
    'currency',       'AED',
    'customer_name',  p_customer->>'full_name',
    'customer_email', p_customer->>'email',
    'lines',          v_lines
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 5 · attach_stripe_session_id() — binds the gateway session to the order
-- ----------------------------------------------------------------------------
create or replace function public.attach_stripe_session_id(
  p_order_id    uuid,
  p_session_id  text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_number text;
begin
  if p_session_id is null or char_length(p_session_id) = 0 then
    raise exception 'stripe_session_id_required';
  end if;

  update public.orders
     set stripe_session_id = p_session_id,
         updated_at = now()
   where id = p_order_id
     and payment_method = 'STRIPE'
     and payment_status = 'pending'
  returning order_number into v_order_number;

  if v_order_number is null then
    /* retrying the same attach is harmless; a different session is refused */
    select order_number into v_order_number
      from public.orders
     where id = p_order_id
       and stripe_session_id = p_session_id;

    if v_order_number is null then
      raise exception 'stripe_pending_order_not_found:%', p_order_id;
    end if;
  end if;

  return json_build_object(
    'order_id',         p_order_id,
    'order_number',     v_order_number,
    'stripe_session_id', p_session_id
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 6 · cancel_stripe_pending_order() — drops an unpaid pending order
-- ----------------------------------------------------------------------------
create or replace function public.cancel_stripe_pending_order(
  p_order_id uuid
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_number text;
begin
  delete from public.orders
   where id = p_order_id
     and payment_method = 'STRIPE'
     and payment_status = 'pending'
  returning order_number into v_order_number;

  return json_build_object(
    'order_id',     p_order_id,
    'order_number', v_order_number,
    'canceled',     v_order_number is not null
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 7 · finalize_stripe_order()
--     The ONLY door from "pending" to "paid". Idempotent by order id:
--       · first call: decrement live stock, mark paid, clear the buyer cart
--       · later calls: return the same paid order, never touch stock twice
-- ----------------------------------------------------------------------------
create or replace function public.finalize_stripe_order(
  p_order_id             uuid,
  p_session_id           text,
  p_payment_intent_id    text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order       public.orders%rowtype;
  v_item        record;
  v_prod_name   text;
  v_prod_stock  integer;
begin
  select * into v_order
    from public.orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'order_missing:%', p_order_id;
  end if;

  if v_order.payment_method <> 'STRIPE' then
    raise exception 'order_not_stripe:%', v_order.order_number;
  end if;

  if v_order.payment_status = 'paid' then
    update public.orders
       set stripe_session_id = coalesce(stripe_session_id, nullif(p_session_id, '')),
           stripe_payment_intent_id = coalesce(stripe_payment_intent_id, nullif(p_payment_intent_id, ''))
     where id = p_order_id
    returning * into v_order;

    return json_build_object(
      'order_id',                 v_order.id,
      'order_number',             v_order.order_number,
      'payment_method',           v_order.payment_method,
      'payment_status',           v_order.payment_status,
      'order_status',             v_order.order_status,
      'subtotal',                 v_order.subtotal,
      'shipping_fee',             v_order.shipping_fee,
      'total_amount',             v_order.total_amount,
      'currency',                 v_order.currency,
      'customer_name',            v_order.customer_name,
      'customer_email',           v_order.customer_email,
      'placed_at',                v_order.placed_at,
      'stripe_session_id',        v_order.stripe_session_id,
      'stripe_payment_intent_id', v_order.stripe_payment_intent_id,
      'already_paid',             true
    );
  end if;

  /* Decrement stock exactly once, refusing to oversell. */
  for v_item in
    select product_id, quantity from public.order_items where order_id = p_order_id
  loop
    update public.products
       set stock = stock - v_item.quantity
     where id = v_item.product_id
       and stock >= v_item.quantity;

    if not found then
      select p.name, p.stock into v_prod_name, v_prod_stock
        from public.products p
       where p.id = v_item.product_id;
      raise exception 'insufficient_stock:%:%',
        coalesce(v_prod_name, 'FAEE piece'), coalesce(v_prod_stock, 0);
    end if;
  end loop;

  update public.orders
     set payment_status = 'paid',
         stripe_session_id = coalesce(nullif(p_session_id, ''), stripe_session_id),
         stripe_payment_intent_id = coalesce(nullif(p_payment_intent_id, ''), stripe_payment_intent_id),
         updated_at = now()
   where id = p_order_id
  returning * into v_order;

  delete from public.cart_items where user_id = v_order.user_id;

  return json_build_object(
    'order_id',                 v_order.id,
    'order_number',             v_order.order_number,
    'payment_method',           v_order.payment_method,
    'payment_status',           v_order.payment_status,
    'order_status',             v_order.order_status,
    'subtotal',                 v_order.subtotal,
    'shipping_fee',             v_order.shipping_fee,
    'total_amount',             v_order.total_amount,
    'currency',                 v_order.currency,
    'customer_name',            v_order.customer_name,
    'customer_email',           v_order.customer_email,
    'placed_at',                v_order.placed_at,
    'stripe_session_id',        v_order.stripe_session_id,
    'stripe_payment_intent_id', v_order.stripe_payment_intent_id,
    'already_paid',             false
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 8 · RLS stays airtight: zero public policies; the audited API (service
--      role) remains the sole writer and reader.
-- ----------------------------------------------------------------------------
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;

revoke all on all tables in schema public from anon, authenticated cascade;
