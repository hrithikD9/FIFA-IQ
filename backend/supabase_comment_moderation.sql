-- FIFA-IQ: hide reported match comments until an admin decides
-- Run in the Supabase SQL editor after supabase_match_comments.sql. Safe to re-run.
--
-- A comment with 3 or more reports is hidden from everyone except its author. Admins see it
-- through the backend (service role), so who may moderate is decided there, not here.

-- When it was hidden; null = visible.
alter table public.match_comments add column if not exists hidden_at timestamptz;

-- Browsers can read comments directly (Realtime needs it), so the database has to hide them
-- too. Restrictive: it narrows the "signed-in users read comments" policy, also if
-- supabase_match_comments.sql is run again later. Not if it exists: supabase_comment_privacy.sql
-- has a stricter one, which running this file again must not undo.
do $$
begin
    if not exists (
        select 1 from pg_policies
        where schemaname = 'public' and tablename = 'match_comments' and policyname = 'match_comments_hide_reported'
    ) then
        create policy "match_comments_hide_reported" on public.match_comments
            as restrictive for select to authenticated using (hidden_at is null or user_id = auth.uid());
    end if;
end;
$$;

-- The third report hides the comment. It is visible again once all its reports are cleared.
-- Security definer: deleting a login in Supabase Auth also deletes the user's reports, and
-- Auth's own role has no rights on these tables.
create or replace function public.comment_reports_hide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        -- One at a time per comment, so reports sent at the same moment are all counted.
        perform 1 from public.match_comments where id = new.comment_id for no key update;
        if (select count(*) from public.comment_reports where comment_id = new.comment_id) >= 3 then
            update public.match_comments set hidden_at = now() where id = new.comment_id and hidden_at is null;
        end if;
    elsif not exists (select 1 from public.comment_reports where comment_id = old.comment_id) then
        update public.match_comments set hidden_at = null where id = old.comment_id and hidden_at is not null;
    end if;
    return null;
end;
$$;

revoke execute on function public.comment_reports_hide() from public, anon, authenticated;

drop trigger if exists comment_reports_hide on public.comment_reports;
create trigger comment_reports_hide after insert or delete on public.comment_reports
    for each row execute function public.comment_reports_hide();

-- Comments that already have 3 reports.
update public.match_comments c set hidden_at = now()
where hidden_at is null and (select count(*) from public.comment_reports r where r.comment_id = c.id) >= 3;
