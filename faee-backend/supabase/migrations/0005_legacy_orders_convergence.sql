-- ============================================================================
-- FAEE · 0005_legacy_orders_convergence.sql
-- Converges a pre-payments legacy DB (orders/order_items from the very first
-- iteration) to the exact column shape that 0004_payments_cod_razorpay.sql
-- requires, so 0004 runs to completion instead of aborting on:
--   · CHECK (total_amount = subtotal + shipping_fee) → columns never existed
--   · idx_orders_payment_state (placed_at desc)      → column never existed
--   · create_cod_order() insert lists `total`        → column never existed
--   · (p_customer->>'email')::citext                 → extension maybe absent
-- Every statement is idempotent: safe to re-run any number of times.
-- Run BEFORE (re-)running 0004.
-- ============================================================================

-- 1 · citext for customer_email (create_cod_order / finalize cast to it)
create extension if not exists citext;

-- 2 · orders — add the columns 0004 assumes but never creates
alter table public.orders add column if not exists subtotal       numeric(10,2);
alter table public.orders add column if not exists shipping_fee   numeric(10,2);
alter table public.orders add column if not exists total          numeric(10,2);
alter table public.orders add column if not exists currency       text default 'AED';
alter table public.orders add column if not exists customer_name  text;
alter table public.orders add column if not exists customer_email citext;
alter table public.orders add column if not exists placed_at      timestamptz default now();

-- 3 · orders — backfill the new columns from legacy data
--     subtotal: sum of the (legacy) order lines, falling back to total_amount
update public.orders o
   set subtotal = coalesce((
         select sum(oi.unit_price * oi.quantity)
           from public.order_items oi
          where oi.order_id = o.id
       ), o.total_amount)
 where o.subtotal is null;

--     shipping_fee: what the legacy total carried beyond the lines subtotal,
--     floored at 0 (a compile of "total_amount - subtotal")
update public.orders o
   set shipping_fee = coalesce(
         case when o.subtotal is not null
              then greatest(o.total_amount - o.subtotal, 0)
         end, 0)
 where o.shipping_fee is null;

--     total & total_amount: re-derived so the future CHECK holds exactly
update public.orders o
   set total        = coalesce(o.subtotal, 0) + coalesce(o.shipping_fee, 0),
       total_amount = coalesce(o.subtotal, 0) + coalesce(o.shipping_fee, 0)
 where o.total is null
    or o.total_amount is null
    or o.total <> o.subtotal + o.shipping_fee
    or o.total_amount <> o.subtotal + o.shipping_fee;

--     customer identity: legacy data kept the buyer on the profile
update public.orders o
   set customer_name  = coalesce(p.full_name, 'FAEE Guest'),
       customer_email = coalesce(p.email, 'unknown@faee.local')
  from public.profiles p
 where p.id = o.user_id
   and (o.customer_name is null or o.customer_email is null);

--     placed_at: the legacy creation timestamp is the placement timestamp
update public.orders o
   set placed_at = o.created_at
 where o.placed_at is null;

--     currency: legacy orders were always AED
update public.orders
   set currency = 'AED'
 where currency is null or currency is null or currency = '';

-- 4 · orders — make the new spine non-negotiable (NOT NULL before 0004 can)
alter table public.orders alter column subtotal      set not null;
alter table public.orders alter column shipping_fee  set not null;
alter table public.orders alter column total         set not null;
alter table public.orders alter column currency      set not null;
alter table public.orders alter column customer_name set not null;
alter table public.orders alter column customer_email set not null;
alter table public.orders alter column placed_at     set not null;

-- 5 · order_items — add the snapshot columns 0004 writes
alter table public.order_items add column if not exists product_name text;
alter table public.order_items add column if not exists image_url    text;
alter table public.order_items add column if not exists line_total   numeric(10,2);

-- 6 · order_items — backfill the snapshots straight from the catalogue
update public.order_items oi
   set product_name = coalesce(p.name, 'FAEE Piece'),
       image_url    = p.image_url,
       line_total   = oi.unit_price * oi.quantity
  from public.products p
 where p.id = oi.product_id
   and (oi.product_name is null or oi.line_total is null);

update public.order_items
   set product_name = 'FAEE Piece'
 where product_name is null;

update public.order_items
   set line_total = unit_price * quantity
 where line_total is null;

-- 7 · order_items — NOT NULL (image_url stays nullable by design)
alter table public.order_items alter column product_name set not null;
alter table public.order_items alter column line_total   set not null;

-- ============================================================================
-- After this file: re-run 0004_payments_cod_razorpay.sql — every one of its
-- columns, constraints, indexes, triggers and functions now validates.
-- ============================================================================
