-- FIFA-IQ: comment privacy
-- Run in the Supabase SQL editor after supabase_browser_access.sql. Safe to re-run; deletes no rows.

-- 1. Browsers read only the columns the app shows. Not user_id, hidden_at or reply_to_id.
--    Realtime leaves out columns a user has no right to. author_club_id comes with a later file
--    (supabase_comment_club.sql), so it is granted only where it exists.
revoke all on public.match_comments from anon, authenticated;
do $$
begin
    execute (
        select format('grant select (%s) on public.match_comments to authenticated', string_agg(quote_ident(attname), ', '))
        from pg_attribute
        where attrelid = 'public.match_comments'::regclass and attname in (
            'id', 'external_match_id', 'parent_id', 'body', 'author_name', 'author_avatar', 'author_club_id', 'fan_team_id',
            'like_count', 'reply_count', 'created_at', 'edited_at')
    );
end;
$$;

-- 2. Whether the signed-in user can see a comment. A function, because a policy can't query its
--    own table; in a schema the API doesn't expose.
create schema if not exists private;
grant usage on schema private to authenticated;
create or replace function private.comment_visible(comment bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.match_comments c
        where c.id = comment and (c.hidden_at is null or c.user_id = auth.uid())
    );
$$;
revoke execute on function private.comment_visible(bigint) from public, anon;
grant execute on function private.comment_visible(bigint) to authenticated;

-- 3. A hidden comment is read only by its author, and its replies are hidden with it.
--    Hiding changes the row, which would send its author a live update with nothing new in it. For
--    one minute the author gets no live updates of that comment, so that one never arrives.
--    request.method is set for API requests and not in Realtime: reading the comment always works.
drop policy if exists "match_comments_hide_reported" on public.match_comments;
create policy "match_comments_hide_reported" on public.match_comments
    as restrictive for select to authenticated using (
        (
            hidden_at is null
            or (
                user_id = auth.uid()
                and (hidden_at < now() - interval '1 minute' or coalesce(current_setting('request.method', true), '') <> '')
            )
        )
        and (parent_id is null or private.comment_visible(parent_id))
    );

-- 4. reply_count now counts hidden replies too. Before, it went down when a reply was hidden,
--    which its author could see. The backend takes them off for everyone else.
create or replace function public.match_comments_count_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        update public.match_comments set reply_count = reply_count + 1 where id = new.parent_id;
    else
        update public.match_comments set reply_count = reply_count - 1 where id = old.parent_id;
    end if;
    return null;
end;
$$;
revoke execute on function public.match_comments_count_replies() from public, anon, authenticated;
drop trigger if exists match_comments_count_replies on public.match_comments;
create trigger match_comments_count_replies after insert or delete on public.match_comments
    for each row execute function public.match_comments_count_replies();

update public.match_comments c set reply_count = r.n
from (select p.id, (select count(*) from public.match_comments x where x.parent_id = p.id) as n
      from public.match_comments p) r
where r.id = c.id and c.reply_count <> r.n;
