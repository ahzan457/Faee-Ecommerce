-- ============================================================================
-- FAEE · Catalog & Storefront CMS — Migration 0012
-- Adds: season + new_in columns to products, catalog_snapshots table
-- for versioned backups on every create/update/delete.
-- Idempotent. Apply via Supabase SQL Editor or `supabase db push`.
-- ============================================================================

-- ---- 1 · Extend products with catalog CMS fields ----------------------------
alter table if exists public.products
  add column if not exists season text check (season in ('All-Season','Winter','Ramadan/Eid','Summer','Autumn','Spring'));

alter table if exists public.products
  add column if not exists new_in boolean not null default false;

alter table if exists public.products
  add column if not exists is_active boolean not null default true;

create index if not exists idx_products_season on public.products (season);
create index if not exists idx_products_new_in on public.products (new_in);
create index if not exists idx_products_active_category on public.products (is_active, category);

-- ensure updated_at trigger exists on products (defensive, idempotent)
drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at
  before update on public.products
  for each row execute function faee_set_updated_at();

-- ---- 2 · catalog_snapshots — versioned backup history -----------------------
create table if not exists public.catalog_snapshots (
  id              uuid primary key default gen_random_uuid(),
  label           text not null check (char_length(label) between 1 and 200),
  snapshot_type   text not null check (snapshot_type in ('create','update','delete','manual','restore')),
  product_id      uuid references public.products (id) on delete set null,
  products        jsonb not null check (jsonb_typeof(products) = 'array'),
  product_count   integer not null check (product_count >= 0),
  created_by      text,
  created_at      timestamptz not null default now()
);

create index if not exists idx_catalog_snapshots_created_at
  on public.catalog_snapshots (created_at desc);
create index if not exists idx_catalog_snapshots_type
  on public.catalog_snapshots (snapshot_type);
create index if not exists idx_catalog_snapshots_product
  on public.catalog_snapshots (product_id);

drop trigger if exists trg_catalog_snapshots_updated_at on public.catalog_snapshots;
create trigger trg_catalog_snapshots_updated_at
  before update on public.catalog_snapshots
  for each row execute function faee_set_updated_at();

-- ---- 3 · Row Level Security (service_role is the sole writer) --------------
alter table public.catalog_snapshots enable row level security;

-- No public/authenticated policies on catalog_snapshots: only the API's
-- service_role key can read or write backup history.

-- ---- 4 · Helpful comment ---------------------------------------------------
comment on table public.catalog_snapshots is
  'Versioned catalog backup snapshots — one row per create/update/delete/manual restore. Full product array payload for point-in-time restore.';
comment on column public.catalog_snapshots.snapshot_type is
  'create | update | delete | manual | restore — the operation that triggered this snapshot';
comment on column public.catalog_snapshots.products is
  'Complete product array at the moment of the snapshot, for full-catalog restore';
