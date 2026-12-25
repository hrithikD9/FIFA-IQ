-- FIFA-IQ: deleted notifications stay deleted
-- Run in the Supabase SQL editor after supabase_comment_privacy.sql. Safe to re-run; deletes no rows.

-- When the user deleted it; null = shown. The row stays, so its dedupe_key keeps the notifier from
-- sending the same event again. The notifier's clean-up removes it 60 days after it was sent.
alter table public.notifications add column if not exists dismissed_at timestamptz;

-- Browsers only read their own notifications, which Realtime needs to deliver new ones. Marking as
-- read and deleting go through the backend: a delete from the browser would really remove the row.
drop policy if exists "notifications_update_own" on public.notifications;
drop policy if exists "notifications_delete_own" on public.notifications;
revoke insert, update, delete, truncate on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
