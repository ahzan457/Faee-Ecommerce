-- ============================================================================
-- FAEE · Migration 0008 · Subscribers (FAEE Circle) — optional member name
-- The API tolerates this column being absent (falls back to email-only
-- inserts), but applying this migration lets "Join the FAEE Circle" persist
-- both the member's Name and Email. Idempotent; safe to replay.
-- ============================================================================

alter table public.subscribers
  add column if not exists name text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'subscribers_name_length_check'
  ) then
    alter table public.subscribers
      add constraint subscribers_name_length_check
      check (name is null or char_length(name) between 1 and 100);
  end if;
end $$;
