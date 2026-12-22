-- ============================================================================
-- FAEE · Admin Console — Migration 0011 · Archive / Monthly Storage + Shipping ETA
--   1. orders.archived_at          timestamptz NULL — non-null means the order
--      has been moved out of Live Orders into persistent Monthly Summary
--      storage. Nothing is deleted; analytics keep reading archived rows.
--   2. orders.archived_from_status text NULL — fulfilment stage at archive time
--      ('shipped' | 'delivered'); order_status itself is never overwritten,
--      so customer tracking and PDF bills stay untouched.
--   3. orders.shipping_eta_days    integer NOT NULL DEFAULT 3 — admin-editable
--      dispatch ETA (1–60 days) shown in Live Orders and used in the one-click
--      WhatsApp confirmation DM.
--
-- Additive + idempotent; safe to replay. No existing rows are modified beyond
-- receiving the default 3-day ETA, and no email/notification objects are
-- created or triggered by this migration.
-- ============================================================================

alter table public.orders add column if not exists archived_at timestamptz;
alter table public.orders add column if not exists archived_from_status text;
alter table public.orders add column if not exists shipping_eta_days integer not null default 3;

alter table public.orders drop constraint if exists orders_archived_from_status_check;
alter table public.orders
  add constraint orders_archived_from_status_check
  check (archived_from_status is null or archived_from_status in ('shipped', 'delivered'));

alter table public.orders drop constraint if exists orders_shipping_eta_days_check;
alter table public.orders
  add constraint orders_shipping_eta_days_check
  check (shipping_eta_days between 1 and 60);

create index if not exists idx_orders_archive
  on public.orders (archived_at, placed_at desc);

notify pgrst, 'reload schema';
