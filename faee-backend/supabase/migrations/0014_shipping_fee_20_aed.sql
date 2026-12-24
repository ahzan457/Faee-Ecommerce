-- ============================================================================
-- FAEE -- 0014_shipping_fee_20_aed.sql
--
-- Delivery is AED 20 on orders below AED 500 (complimentary at AED 500+).
-- Redefines the three checkout RPCs that price shipping so existing databases
-- pick up the new fee without touching orders, Stripe config or auth.
-- Idempotent: safe to re-run.
-- ============================================================================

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
begin
  v_priced   := public.faee_price_lines(p_items, false);
  v_subtotal := (v_priced->>'subtotal')::numeric(10,2);
  /* Complimentary shipping on FAEE orders of AED 500 or more */
  v_fee      := case when v_subtotal >= 500.00 then 0.00 else 20.00 end;

  return json_build_object(
    'lines',         v_priced->'lines',
    'subtotal',      v_subtotal,
    'shipping_fee',  v_fee,
    'total_amount',  v_subtotal + v_fee,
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
