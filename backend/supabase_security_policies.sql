-- FIFA-IQ: tighten browser write access
-- Run in the Supabase SQL editor after supabase_notifications.sql. Safe to re-run.
--
-- The browser only reads and deletes these rows directly; every write goes
-- through the backend (service-role key, which bypasses RLS). These policies let
-- a signed-in user write rows with the public anon key and their own token:
--   * predictions: any probabilities and model_version, skipping the server's
--     recomputation with the model;
--   * follows: past the backend's limit of 200 follows.
-- The select / delete "own rows" policies stay.

drop policy if exists "predictions_insert_own" on public.predictions;
drop policy if exists "predictions_update_own" on public.predictions;
drop policy if exists "follows_insert_own" on public.follows;

-- Notifications: browsers only read them (see also supabase_notifications_dismissed.sql).
-- Revoking the table privilege also removes an earlier one on the read_at column.
revoke insert, update, delete, truncate on public.notifications from anon, authenticated;
