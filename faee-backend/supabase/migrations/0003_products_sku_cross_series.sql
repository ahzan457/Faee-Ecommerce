-- ============================================================================
-- FAEE · Luxury E-commerce — Migration 0003 · cross-series SKU reuse
-- ============================================================================
-- WHY: the supplier-locked SKU sheets legitimately re-use one numbering
-- series across collections (KF001–KF005 Kaftan Tops · KF001–KF004 Kids
-- Frocks). The frontend registry holds these codes verbatim; the earlier
-- global UNIQUE(sku) constraint (products_sku_key) forced seed scripts to
-- re-code those codes, violating source truth.
--
-- FIX: drop UNIQUE(sku), replace with UNIQUE(sku, category) — duplicates
-- remain impossible *within* a series (same category), but cross-series
-- reuse stays possible exactly as the source defines it.
--
-- Apply with:  Supabase → SQL Editor → paste & Run     (or supabase db push)
-- Idempotent.  scripts/seed-from-source.js applies this automatically when
-- DATABASE_URL is present in faee-backend/.env.
-- ============================================================================

BEGIN;

-- the global uniqueness claim on suppliers' re-used codes goes
ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_sku_key;

-- uniqueness moves to the product's own series scope (sku within category)
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_sku_category
  ON public.products (sku, category);

COMMIT;
