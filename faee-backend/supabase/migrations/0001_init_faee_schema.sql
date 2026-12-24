-- ============================================================================
-- FAEE · Luxury E-commerce — Migration 0001 · Initial Schema
-- Tables : profiles · products · cart_items · orders · order_items · subscribers
-- Extras : updated_at triggers, performance indexes, place_order() checkout RPC
-- Guarantees:
--   * gen_random_uuid() primary keys (pgcrypto)
--   * citext emails (case-insensitive uniqueness)
--   * explicit FOREIGN KEYS with cascade rules, CHECKs and UNIQUEs
--   * Row Level Security ENABLED on every table with ZERO public policies:
--     the Node API holds the service_role key and is the sole writer.
-- Apply with:  supabase db push          (Supabase CLI)
--          or  supabase/migrations/0001_init_faee_schema.sql via SQL Editor.
-- Idempotent; safe to replay.
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ----------------------------------------------------------------------------
-- shared trigger: keep updated_at honest on every mutation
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
-- profiles — FAEE customers (role-gated; 'admin' is provisioned manually)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  password_hash text   not null check (length(password_hash) between 59 and 60), -- bcrypt $2a/$2b
  full_name     text   check (char_length(full_name) between 2 and 100),
  role          text   not null default 'customer' check (role in ('customer','admin')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- products — the FAEE collection (no seeded rows: merchandising inserts data)
-- ----------------------------------------------------------------------------
create table if not exists public.products (
  id               uuid primary key default gen_random_uuid(),
  sku              text        not null unique check (char_length(sku) between 3 and 40),
  name             text        not null check (char_length(name) between 2 and 200),
  description      text        check (char_length(description) <= 3000),
  category         text        not null check (category in
                     ('kaftan','hijabs','cordset','prayerwear','nightwear','maternity','kids','accessories')),
  subcategory      text        check (char_length(subcategory) between 1 and 100),
  price            numeric(10,2) not null check (price >= 0),
  compare_at_price numeric(10,2) check (compare_at_price is null or compare_at_price >= 0),
  currency         text        not null default 'AED' check (currency in ('AED','USD')),
  stock            integer     not null default 0 check (stock >= 0),
  image_url        text        check (image_url ~ '^https?://[^\s]+$'),
  images           jsonb       not null default '[]'::jsonb check (jsonb_typeof(images) = 'array'),
  is_active        boolean     not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create unique index if not exists idx_products_cat_sub_name
  on public.products (category, subcategory, name);

create index if not exists idx_products_category on public.products (category);
create index if not exists idx_products_active   on public.products (is_active, created_at desc);
create index if not exists idx_products_price    on public.products (price);

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- cart_items — one row per (user, product); overwrite-on-merge semantics are
-- enforced by the UNIQUE pair, cascades keep orphans impossible.
-- ----------------------------------------------------------------------------
create table if not exists public.cart_items (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid   not null references public.profiles (id) on delete cascade,
  product_id  uuid   not null references public.products (id) on delete cascade,
  quantity    integer not null check (quantity between 1 and 99),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, product_id)
);

create index if not exists idx_cart_user on public.cart_items (user_id, created_at);

drop trigger if exists trg_cart_updated_at on public.cart_items;
create trigger trg_cart_updated_at
  before update on public.cart_items
  for each row execute function faee_set_updated_at();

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
-- subscribers — the FAEE Circle
-- ----------------------------------------------------------------------------
create table if not exists public.subscribers (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  subscribed_at timestamptz not null default now()
);

-- ============================================================================
-- place_order() — the entire checkout as ONE atomic transaction:
--   1. validates payload shape
--   2. locks every product row  (SELECT … FOR UPDATE → no overselling)
--   3. computes subtotal from authoritative server-side prices
--   4. inserts order + line snapshots, decrements live stock
--   5. clears the buyer's cart
-- Business exceptions use well-known message prefixes that the API maps
-- to precise HTTP 409 responses ('insufficient_stock:', 'product_not_available:').
-- ============================================================================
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
  ------------------------------------------------------------------ payload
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

  ---------------------------------------------------------------- stock + pricing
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

  ---------------------------------------------------------------- totals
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

  ---------------------------------------------------------------- line items + stock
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

  ---------------------------------------------------------------- clear the bag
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

-- ============================================================================
-- ROW LEVEL SECURITY — enabled on all tables, ZERO public policies:
-- service_role (the API's dedicated key) bypasses RLS; anon and any future
-- Supabase-authenticated role are denied by default. This is the guarantee.
-- ============================================================================
alter table public.profiles    enable row level security;
alter table public.products    enable row level security;
alter table public.cart_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.subscribers enable row level security;

revoke all on all tables in schema public from anon, authenticated cascaded;
