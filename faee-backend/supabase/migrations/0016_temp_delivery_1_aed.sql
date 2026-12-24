-- ============================================================================
-- FAEE -- 0016_temp_delivery_1_aed.sql
--
-- TEMPORARY LIVE WEBHOOK VERIFICATION TEST MIGRATION
--   · delivery = AED 1 below AED 500 (whole integer, no fils/decimals)
--   · delivery = AED 0 / complimentary at AED 500+
--   · ORIGINAL PRODUCTION FEE WAS AED 20 — restore to 20 after testing by
--     re-running 0015_whole_aed_rounding.sql (or reverting the three `else 1`
--     branches below back to `else 20`).
--
-- Preserves whole-AED rounding:
--   · product unit price rounded to the nearest whole AED
--   · line_total = rounded unit_price * quantity
--   · subtotal = exact sum of line totals
--   · total = subtotal + delivery
--
-- Redefines the checkout RPCs to match schema.sql without touching orders,
-- Stripe keys/env, webhook verification or auth.
-- Idempotent: safe to re-run.
-- ============================================================================

create or replace function public.faee_price_lines(
  p_items jsonb,
  p_lock  boolean
)
returns jsonb
language plpgsql
set search_path = public, extensions
as $$
declare
  v_item       jsonb;
  v_prod       record;
  v_qty        integer;
  v_size       text;
  v_unit       numeric(10,2);
  v_line_total numeric(10,2);
  v_subtotal   numeric(10,2) := 0;
  v_lines      jsonb := '[]'::jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then
    raise exception 'order_must_contain_1_to_30_items';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce(
      nullif(btrim(coalesce(v_item->>'quantity', '')), '')::integer,
      nullif(btrim(coalesce(v_item->>'qty', '')), '')::integer,
      0
    );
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

    /* Whole AED only: round the unit price first, then multiply by quantity
       so line_total always matches unit_price * quantity exactly. */
    v_unit       := round(v_prod.price)::numeric(10,2);
    v_line_total := v_unit * v_qty;
    v_subtotal   := v_subtotal + v_line_total;

    v_lines := v_lines || jsonb_build_object(
      'product_id',   v_prod.id,
      'sku',          v_prod.sku,
      'product_name', v_prod.name,
      'image_url',    v_prod.image_url,
      'unit_price',   v_unit,
      'quantity',     v_qty,
      'line_total',   v_line_total,
      'size',         v_size
    );
  end loop;

  return jsonb_build_object('lines', v_lines, 'subtotal', v_subtotal);
end;
$$;

create or replace function public.quote_order(
  p_items jsonb
)
returns json
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  v_priced   jsonb;
  v_subtotal numeric(10,2);
  v_fee      numeric(10,2);
  v_total    numeric(10,2);
begin
  v_priced   := public.faee_price_lines(p_items, false);
  v_subtotal := (v_priced->>'subtotal')::numeric(10,2);
  /* Complimentary shipping on FAEE orders of AED 500 or more.
     TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  v_fee      := case when v_subtotal >= 500 then 0 else 1 end; /* restore 20 after test */
  v_total    := v_subtotal + v_fee;

  return json_build_object(
    'lines',         v_priced->'lines',
    'subtotal',      v_subtotal,
    'shipping_fee',  v_fee,
    'total_amount',  v_total,
    'currency',      'AED'
  );
end;
$$;

create or replace function public.create_cod_order(
  p_user_id   uuid,
  p_items     jsonb,
  p_customer  jsonb,
  p_shipping  jsonb
)
returns json
language plpgsql
security definer
set search_path = public, extensions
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
  /* TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  v_fee          := case when v_subtotal >= 500 then 0 else 1 end; /* restore 20 after test */
  v_total        := v_subtotal + v_fee;
  v_order_number := public.faee_generate_order_number();

  insert into public.orders (
    user_id, order_number, payment_method, payment_status, order_status,
    subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address
  ) values (
    p_user_id, v_order_number, 'COD', 'pending', 'processing',
    v_subtotal, v_fee, v_total, 'AED',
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
      (v_item->>'line_total')::numeric(10,2),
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
    'total_amount',   v_total,
    'currency',       'AED'
  );
end;
$$;

create or replace function public.create_stripe_pending_order(
  p_user_id   uuid,
  p_items     jsonb,
  p_customer  jsonb,
  p_shipping  jsonb
)
returns json
language plpgsql
security definer
set search_path = public, extensions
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
  /* TEMP WEBHOOK VERIFICATION TEST: AED 1 below AED 500 (original was AED 20). */
  v_fee          := case when v_subtotal >= 500 then 0 else 1 end; /* restore 20 after test */
  v_total        := v_subtotal + v_fee;
  v_order_number := public.faee_generate_order_number();

  insert into public.orders (
    user_id, order_number, payment_method, payment_status, order_status,
    subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address
  ) values (
    p_user_id, v_order_number, 'STRIPE', 'pending', 'processing',
    v_subtotal, v_fee, v_total, 'AED',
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
      (v_item->>'line_total')::numeric(10,2),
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
    'total_amount',   v_total,
    'currency',       'AED',
    'customer_name',  p_customer->>'full_name',
    'customer_email', p_customer->>'email',
    'lines',          v_lines
  );
end;
$$;

notify pgrst, 'reload schema';
