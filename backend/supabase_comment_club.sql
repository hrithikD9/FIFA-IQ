-- FIFA-IQ: the author's favourite club on match comments
-- Run in the Supabase SQL editor after supabase_notifications_dismissed.sql. Safe to re-run; changes no comments.

-- Its football-data.org id; null = none. Only the id: the app looks up the name and crest in its team list.
alter table public.match_comments add column if not exists author_club_id bigint;

-- Browsers may read it, so live comments have it too. Nothing else about the author becomes readable.
grant select (author_club_id) on public.match_comments to authenticated;
