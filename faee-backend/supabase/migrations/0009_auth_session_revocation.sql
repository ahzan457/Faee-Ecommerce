-- ============================================================================
-- FAEE · Luxury E-commerce — Migration 0009 · Auth Session Revocation
-- Adds profiles.token_version so every issued HS256 JWT is bound to the
-- account's current credential generation. Sign-out increments the version,
-- immediately invalidating every previously issued token for that account.
--
-- Additive + idempotent; safe to replay. No email/notification objects are
-- created or triggered by this migration.
-- ============================================================================

alter table public.profiles
  add column if not exists token_version integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_token_version_check'
  ) then
    alter table public.profiles
      add constraint profiles_token_version_check check (token_version >= 0);
  end if;
end $$;

notify pgrst, 'reload schema';
