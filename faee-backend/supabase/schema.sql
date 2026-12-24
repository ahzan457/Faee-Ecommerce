-- ============================================================================
-- FAEE · Luxury E-commerce — Supabase Schema (Postgres)
-- Conventions:
--   * gen_random_uuid() primary keys (pgcrypto — pre-enabled on Supabase)
--   * citext emails (case-insensitive uniqueness, pre-enabled on Supabase)
--   * explicit CHECKs, FOREIGN KEYS, UNIQUEs and updated_at triggers
--   * Row Level Security ENABLED on every table with NO anon/authenticated
--     policies: the Node API holds the service_role key and is the sole
--     writer, so Postgres enforces the guarantee "nobody reads or writes
--     FAEE data except through the audited API".
-- Apply with the Supabase SQL Editor or `supabase db push`. Idempotent.
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ----------------------------------------------------------------------------
-- triggers: keep updated_at honest on every mutation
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

-- orders: derive the legacy combined `status` column and the `total_amount`
-- mirror on every write — both remain honest forever, from any code path.
create or replace function faee_orders_sync_columns()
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

-- ----------------------------------------------------------------------------
-- profiles — customers of FAEE (role-gated; 'admin' is provisioned manually)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  password_hash text   not null check (length(password_hash) between 59 and 60), -- bcrypt $2a/$2b
  full_name     text   not null check (char_length(full_name) between 2 and 100),
  role          text   not null default 'customer' check (role in ('customer','admin')),
  token_version integer not null default 0 check (token_version >= 0),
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
  season           text        check (season in ('All-Season','Winter','Ramadan/Eid','Summer','Autumn','Spring')),
  new_in           boolean     not null default false,
  sizes            text,                          /* JSON array of size labels, e.g. ["M","L","XL","One Size"] */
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
-- catalog_snapshots — versioned backup history for the Catalog & Storefront CMS
-- One row per create/update/delete/manual restore. Only the API's service_role
-- key can read or write (RLS enabled, no public policies).
-- ----------------------------------------------------------------------------
create table if not exists public.catalog_snapshots (
  id              uuid primary key default gen_random_uuid(),
  label           text not null check (char_length(label) between 1 and 200),
  snapshot_type   text not null check (snapshot_type in ('create','update','delete','manual','restore')),
  product_id      uuid references public.products (id) on delete set null,
  products        jsonb not null check (jsonb_typeof(products) = 'array'),
  product_count   integer not null check (product_count >= 0),
  created_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_catalog_snapshots_created_at
  on public.catalog_snapshots (created_at desc);
create index if not exists idx_catalog_snapshots_type
  on public.catalog_snapshots (snapshot_type);
create index if not exists idx_catalog_snapshots_product
  on public.catalog_snapshots (product_id);

alter table public.catalog_snapshots enable row level security;

drop trigger if exists trg_catalog_snapshots_updated_at on public.catalog_snapshots;
create trigger trg_catalog_snapshots_updated_at
  before update on public.catalog_snapshots
  for each row execute function faee_set_updated_at();

-- ----------------------------------------------------------------------------
-- cart_items — one row per (user, product); quantity overlaps FK here:
--   composite FK + ON UPDATE cascade keeps the snapshot pair always aligned.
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
-- orders — money is written by create_cod_order() / create_stripe_pending_order()
-- / finalize_stripe_order() only; payment state and fulfilment state are
-- separated, and a human order_number drives the public tracking endpoint.
-- ----------------------------------------------------------------------------
create table if not exists public.orders (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid   not null references public.profiles (id) on delete restrict,
  order_number    text   not null unique
                    check (order_number ~ '^FAEE-[0-9]{4}-[A-F0-9]{8}$'),
  -- legacy combined status (kept in sync by trg_orders_sync_columns)
  status          text   not null default 'pending'
                    check (status in ('pending','paid','processing','shipped','delivered','cancelled')),
  payment_method  text   not null default 'COD'
                    check (payment_method in ('COD','STRIPE')),
  payment_status  text   not null default 'pending'
                    check (payment_status in ('pending','paid','failed')),
  order_status    text   not null default 'processing'
                    check (order_status in ('confirmed','processing','shipped','out_for_delivery','delivered','cancelled')),
  subtotal        numeric(10,2) not null check (subtotal >= 0),
  shipping_fee    numeric(10,2) not null check (shipping_fee >= 0),
  total           numeric(10,2) not null check (total >= 0),
  total_amount    numeric(10,2) not null check (total_amount >= 0),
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
  stripe_session_id        text,
  stripe_payment_intent_id text,
  placed_at       timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Archive / Monthly Storage + Shipping ETA (migration 0011). archived_at is
  -- NULL while an order is live in the admin pipeline; once set, the order is
  -- stored for monthly analytics without being deleted or changing tracking.
  archived_at       timestamptz,
  archived_from_status text
                      check (archived_from_status is null or archived_from_status in ('shipped','delivered')),
  shipping_eta_days integer not null default 3
                      check (shipping_eta_days between 1 and 60),
  constraint orders_total_matches check (total = subtotal + shipping_fee),
  constraint orders_total_amount_matches check (total_amount = subtotal + shipping_fee)
);

create index if not exists idx_orders_user on public.orders (user_id, placed_at desc);
create unique index if not exists ux_orders_stripe_session
  on public.orders (stripe_session_id) where stripe_session_id is not null;
create unique index if not exists ux_orders_stripe_payment
  on public.orders (stripe_payment_intent_id) where stripe_payment_intent_id is not null;
create index if not exists idx_orders_payment_state
  on public.orders (payment_status, order_status, placed_at desc);
create index if not exists idx_orders_archive
  on public.orders (archived_at, placed_at desc);

drop trigger if exists trg_orders_sync_columns on public.orders;
create trigger trg_orders_sync_columns
  before insert or update on public.orders
  for each row execute function faee_orders_sync_columns();

drop trigger if exists trg_orders_updated_at on public.orders;
create trigger trg_orders_updated_at
  before update on public.orders
  for each row execute function faee_set_updated_at();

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
  size          text    check (size is null or char_length(size) between 1 and 60),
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
  name          text check (name is null or char_length(name) between 1 and 100),
  subscribed_at timestamptz not null default now()
);

-- ============================================================================
-- shared order-number generator — collision-checked (10 attempts, then fail)
-- ============================================================================
create or replace function public.faee_generate_order_number()
returns text
language plpgsql
set search_path = public, extensions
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

-- ============================================================================
-- shared pricer — resolves every product from public.products (optionally
-- SELECT … FOR UPDATE: no overselling), computes the subtotal from
-- AUTHORITATIVE prices and returns immutable line snapshots.
-- Business exceptions use well-known message prefixes that the API maps
-- to precise HTTP 409 responses ('insufficient_stock:', 'product_not_available:').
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

-- ============================================================================
-- quote_order() — read-only price quote for the payment step (no locks)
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

-- ============================================================================
-- create_cod_order() — the entire COD checkout as ONE atomic transaction:
--   lock bag rows (SELECT … FOR UPDATE → no overselling), compute money
--   server-side from authoritative prices, insert the order
--   (payment_method 'COD', payment_status 'pending', order_status
--   'processing'), snapshot lines, decrement live stock, clear the bag.
-- ============================================================================
create or replace function public.create_cod_order(
  p_user_id   uuid,
  p_items     jsonb,   -- [{"product_id":"<uuid>","quantity":2}, …]
  p_customer  jsonb,   -- {"full_name":"…","email":"…"}
  p_shipping  jsonb    -- {"phone","address_line_1","address_line_2","city","country","postal_code"}
)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_priced        jsonb;
  v_lines         jsonb;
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

-- ============================================================================
-- create_stripe_pending_order() — snapshot the bag before Stripe Checkout.
-- Locks and prices the bag from public.products, writes a pending STRIPE
-- order and its immutable line snapshots. Deliberately does NOT decrement
-- stock or clear the cart — that happens only after Stripe confirms money.
-- ============================================================================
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

-- ============================================================================
-- attach_stripe_session_id() — binds the gateway session to the order
-- ============================================================================
create or replace function public.attach_stripe_session_id(
  p_order_id    uuid,
  p_session_id  text
)
returns json
language plpgsql
security definer
set search_path = public, extensions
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
    select order_number into v_order_number
      from public.orders
     where id = p_order_id
       and stripe_session_id = p_session_id;

    if v_order_number is null then
      raise exception 'stripe_pending_order_not_found:%', p_order_id;
    end if;
  end if;

  return json_build_object(
    'order_id',          p_order_id,
    'order_number',      v_order_number,
    'stripe_session_id', p_session_id
  );
end;
$$;

-- ============================================================================
-- cancel_stripe_pending_order() — drops an unpaid pending order
-- ============================================================================
create or replace function public.cancel_stripe_pending_order(
  p_order_id uuid
)
returns json
language plpgsql
security definer
set search_path = public, extensions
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

-- ============================================================================
-- finalize_stripe_order() — the ONLY door from "pending" to "paid".
-- Idempotent by order id:
--   · first call: decrement live stock, mark paid, clear the buyer cart
--   · later calls: return the same paid order, never touch stock twice
-- ============================================================================
create or replace function public.finalize_stripe_order(
  p_order_id             uuid,
  p_session_id           text,
  p_payment_intent_id    text
)
returns json
language plpgsql
security definer
set search_path = public, extensions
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

-- ============================================================================
-- place_order() → compatibility wrapper (legacy callers become COD)
-- ============================================================================
create or replace function public.place_order(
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
begin
  return public.create_cod_order(p_user_id, p_items, p_customer, p_shipping);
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
