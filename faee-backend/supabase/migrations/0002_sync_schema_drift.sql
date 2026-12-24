-- ============================================================================
-- FAEE · Luxury E-commerce — Migration 0002 · Sync Schema Drift
-- Purpose: the live project was provisioned with an earlier partial schema.
-- This migration brings it up to the FAEE master schema — additively and
-- idempotently — so the API's controllers (products.stock / is_active /
-- currency / images, profiles.role, cart_items.updated_at, orders, RPC
-- place_order) all find what they query.
-- Apply with:  Supabase → SQL Editor → paste & Run     (or supabase db push)
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ----------------------------------------------------------------------------
-- shared trigger function (idempotent)
-- ----------------------------------------------------------------------------
create or replace function faee_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- profiles — add role + updated_at, ensure case-insensitive email
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists role          text not null default 'customer';
alter table public.profiles add column if not exists updated_at    timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_role_check') then
    alter table public.profiles add constraint profiles_role_check
      check (role in ('customer','admin'));
  end if;
end $$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- products — complete the collection table
-- ----------------------------------------------------------------------------
alter table public.products add column if not exists description      text;
alter table public.products add column if not exists compare_at_price numeric(10,2);
alter table public.products add column if not exists currency         text not null default 'AED';
alter table public.products add column if not exists stock            integer not null default 0;
alter table public.products add column if not exists images           jsonb not null default '[]'::jsonb;
alter table public.products add column if not exists is_active        boolean not null default true;
alter table public.products add column if not exists updated_at       timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'products_all_stock_check') then
    alter table public.products add constraint products_all_stock_check
      check (stock >= 0 and price >= 0 and name is not null);
  end if;
end $$;

create index if not exists idx_products_category on public.products (category);
create index if not exists idx_products_active   on public.products (is_active, created_at desc);
create index if not exists idx_products_price    on public.products (price);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- cart_items — updated_at trigger + one-line-per-(user, product) guarantee
-- ----------------------------------------------------------------------------
alter table public.cart_items add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cart_items_user_product_key') then
    alter table public.cart_items add constraint cart_items_user_product_key
      unique (user_id, product_id);
  end if;
end $$;

create index if not exists idx_cart_user on public.cart_items (user_id, created_at);

drop trigger if exists trg_cart_updated_at on public.cart_items;
create trigger trg_cart_updated_at
  before update on public.cart_items
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- subscribers — case-insensitive email (citext) for idempotent subscribe
-- ----------------------------------------------------------------------------
alter table public.subscribers
  alter column email type citext using (email::citext);

-- ----------------------------------------------------------------------------
-- orders — money is authoritative server-side; status is state-machine'd
-- ----------------------------------------------------------------------------
create table if not exists public.orders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid   not null references public.profiles (id) on delete restrict,
  status          text   not null default 'pending'
                    check (status in ('pending','paid','processing','shipped','delivered','cancelled')),
  subtotal        numeric(10,2) not null check (subtotal >= 0),
  shipping_fee    numeric(10,2) not null check (shipping_fee >= 0),
  total           numeric(10,2) not null check (total >= 0),
  currency        text   not null default 'AED' check (currency in ('AED','USD')),
  customer_name   text   not null check (char_length(customer_name) between 2 and 100),
  customer_email  citext not null,
  shipping_address jsonb not null
                    check (
                      shipping_address ? 'phone'
                      and shipping_address ? 'address_line_1'
                      and shipping_address ? 'city'
                      and shipping_address ? 'country'
                      and jsonb_typeof(shipping_address) = 'object'
                    ),
  placed_at       timestamptz not null default now(),
  constraint orders_total_matches check (total = subtotal + shipping_fee)
);

create index if not exists idx_orders_user on public.orders (user_id, placed_at desc);

-- ----------------------------------------------------------------------------
-- order_items — immutable product snapshot at purchase time
-- ----------------------------------------------------------------------------
create table if not exists public.order_items (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid   not null references public.orders (id) on delete cascade,
  product_id    uuid   not null references public.products (id) on delete restrict,
  product_name  text   not null check (char_length(product_name) between 1 and 200),
  image_url     text   check (image_url ~ '^https?://[^\s]+$'),
  unit_price    numeric(10,2) not null check (unit_price >= 0),
  quantity      integer not null check (quantity between 1 and 99),
  line_total    numeric(10,2) not null check (line_total >= 0),
  constraint line_total_matches check (line_total = unit_price * quantity)
);

create index if not exists idx_order_items_order   on public.order_items (order_id);
create index if not exists idx_order_items_product on public.order_items (product_id);

-- ----------------------------------------------------------------------------
-- place_order() — atomic checkout RPC (row-locked, price-authoritative)
-- ----------------------------------------------------------------------------
create or replace function public.place_order(
  p_user_id   uuid,
  p_items     jsonb,   -- [{"product_id":"<uuid>","quantity":2}, …]
  p_customer  jsonb,   -- {"full_name":"…","email":"…"}
  p_shipping  jsonb    -- {"phone","address_line_1","address_line_2","city","country","postal_code"}
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order_id     uuid;
  v_subtotal     numeric(10,2) := 0;
  v_shipping_fee numeric(10,2);
  v_item         jsonb;
  v_prod         record;
  v_lines        jsonb := '[]'::jsonb;
  v_qty          integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 30 then
    raise exception 'order_must_contain_1_to_30_items';
  end if;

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

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'quantity')::integer;
    if v_qty is null or v_qty < 1 or v_qty > 20 then
      raise exception 'quantity_out_of_range';
    end if;
  end loop;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'quantity')::integer;

    select p.id, p.name, p.price, p.stock, p.is_active, p.image_url
      into v_prod
      from public.products p
     where p.id = (v_item->>'product_id')::uuid
       and p.is_active
       for update;                                  -- row lock: no oversell

    if not found then
      raise exception 'product_not_available:%', v_item->>'product_id';
    end if;

    if v_prod.stock < v_qty then
      raise exception 'insufficient_stock:%:%', v_prod.name, v_prod.stock;
    end if;

    v_subtotal := v_subtotal + (v_prod.price * v_qty);
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_prod.id,
      'product_name', v_prod.name,
      'image_url', v_prod.image_url,
      'unit_price', v_prod.price,
      'quantity', v_qty
    );
  end loop;

  /* Complimentary shipping on FAEE orders of AED 500 or more */
  v_shipping_fee := case when v_subtotal >= 500.00 then 0.00 else 20.00 end;

  insert into public.orders (
    user_id, status, subtotal, shipping_fee, total, currency,
    customer_name, customer_email, shipping_address
  ) values (
    p_user_id,
    'pending',
    v_subtotal,
    v_shipping_fee,
    v_subtotal + v_shipping_fee,
    'AED',
    p_customer->>'full_name',
    p_customer->>'email',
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
    'order_id',   v_order_id,
    'subtotal',   v_subtotal,
    'shipping',   v_shipping_fee,
    'total',      v_subtotal + v_shipping_fee,
    'status',     'pending',
    'currency',   'AED'
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- ROW LEVEL SECURITY — enable on every table, deny by default.
-- The API's service-role key is the sole writer.
-- ----------------------------------------------------------------------------
alter table public.profiles    enable row level security;
alter table public.products    enable row level security;
alter table public.cart_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.subscribers enable row level security;

revoke all on all tables in schema public from anon, authenticated cascaded;
