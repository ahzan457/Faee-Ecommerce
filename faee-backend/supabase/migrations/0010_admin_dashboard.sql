-- ============================================================================
-- FAEE · Luxury E-commerce — Migration 0010 · Admin Dashboard & Fulfilment
--   1. orders.order_status now supports the full live pipeline:
--        confirmed → processing → shipped → out_for_delivery → delivered
--        (+ cancelled at any point)
--   2. Legacy orders.status sync trigger understands out_for_delivery.
--   3. order_items.size snapshots the selected size (optional, ≤ 60 chars).
--   4. Checkout RPCs persist size alongside each immutable line snapshot.
--
-- Additive + idempotent; safe to replay. No email/notification objects are
-- created or triggered by this migration.
-- ============================================================================

-- 1 · order_status pipeline ---------------------------------------------------
alter table public.orders drop constraint if exists orders_order_status_check;
alter table public.orders
  add constraint orders_order_status_check
  check (order_status in ('confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'));

-- 2 · legacy combined `status` sync trigger ----------------------------------
create or replace function public.faee_orders_sync_columns()
returns trigger
language plpgsql
as $$
begin
  new.total_amount := new.subtotal + new.shipping_fee;

  new.status := case
    when new.order_status = 'cancelled'                        then 'cancelled'
    when new.order_status in ('shipped', 'out_for_delivery')   then 'shipped'
    when new.order_status = 'delivered'                        then 'delivered'
    when new.payment_status = 'paid'                           then 'paid'
    else 'pending'
  end;

  return new;
end;
$$;

-- 3 · per-line size snapshot --------------------------------------------------
alter table public.order_items add column if not exists size text;
alter table public.order_items drop constraint if exists order_items_size_check;
alter table public.order_items
  add constraint order_items_size_check
  check (size is null or char_length(size) between 1 and 60);

-- 4 · pricing helper carries optional size through to checkout RPCs ----------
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
  v_size     text;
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

    v_size := nullif(left(btrim(coalesce(v_item->>'size', '')), 60), '');

    if p_lock then
      select p.id, p.sku, p.name, p.price, p.stock, p.image_url
        into v_prod
        from public.products p
       where p.id  = (v_item->>'product_id')::uuid
         and p.is_active
         for update;                                  -- row lock: no oversell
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
      'quantity',     v_qty,
      'size',         v_size
    );
  end loop;

  return jsonb_build_object('lines', v_lines, 'subtotal', v_subtotal);
end;
$$;

-- 5 · create_cod_order() snapshots size --------------------------------------
create or replace function public.create_cod_order(
  p_user_id   uuid,
  p_items     jsonb,   -- [{"product_id":"<uuid>","quantity":2,"size":"Free Size"}, …]
  p_customer  jsonb,   -- {"full_name":"…","email":"…"}
  p_shipping  jsonb    -- {"phone","address_line_1","address_line_2","city","country","postal_code"}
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
  v_fee          := case when v_subtotal >= 500.00 then 0.00 else 40.00 end;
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
      order_id, product_id, product_name, image_url, unit_price, quantity, line_total, size
    ) values (
      v_order_id,
      (v_item->>'product_id')::uuid,
      v_item->>'product_name',
      v_item->>'image_url',
      (v_item->>'unit_price')::numeric(10,2),
      (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric(10,2) * (v_item->>'quantity')::integer,
      nullif(left(btrim(coalesce(v_item->>'size', '')), 60), '')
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
    'total_amount',   v_subtotal + v_fee,
    'currency',       'AED'
  );
end;
$$;

-- 6 · create_stripe_pending_order() snapshots size ---------------------------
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
  v_fee          := case when v_subtotal >= 500.00 then 0.00 else 40.00 end;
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
      order_id, product_id, product_name, image_url, unit_price, quantity, line_total, size
    ) values (
      v_order_id,
      (v_item->>'product_id')::uuid,
      v_item->>'product_name',
      v_item->>'image_url',
      (v_item->>'unit_price')::numeric(10,2),
      (v_item->>'quantity')::integer,
      (v_item->>'unit_price')::numeric(10,2) * (v_item->>'quantity')::integer,
      nullif(left(btrim(coalesce(v_item->>'size', '')), 60), '')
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

notify pgrst, 'reload schema';
