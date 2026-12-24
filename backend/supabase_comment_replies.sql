-- FIFA-IQ: replies to match comments, one level deep
-- Run in the Supabase SQL editor after supabase_comment_moderation.sql. Safe to re-run.
--
-- A reply is a row in match_comments with a parent, so the length check, likes, reports, hiding
-- at the third report, Realtime and the access policies apply to it as they are.

-- The top-level comment this is a reply to; null = a top-level comment. Deleting a comment
-- deletes its replies.
alter table public.match_comments
    add column if not exists parent_id bigint references public.match_comments (id) on delete cascade;

-- When someone answers a reply: that reply, so its author can be told. Null for a direct reply.
alter table public.match_comments
    add column if not exists reply_to_id bigint references public.match_comments (id) on delete set null;

-- Replies that aren't hidden; kept by a trigger. Always 0 on a reply.
alter table public.match_comments
    add column if not exists reply_count integer not null default 0 check (reply_count >= 0);

create index if not exists idx_match_comments_replies on public.match_comments (parent_id, id) where parent_id is not null;
create index if not exists idx_match_comments_reply_to on public.match_comments (reply_to_id) where reply_to_id is not null;

-- One level only, within one match, whatever the client. A parent that doesn't exist is left to
-- the foreign key.
create or replace function public.match_comments_check_reply()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if tg_op = 'UPDATE' then
        if new.parent_id is distinct from old.parent_id then
            raise exception 'a comment cannot be moved to another thread' using errcode = 'P0001';
        end if;
    elsif exists (
        select 1 from public.match_comments p
        where p.id = new.parent_id and (p.parent_id is not null or p.external_match_id <> new.external_match_id)
    ) then
        raise exception 'the parent must be a top-level comment on the same match' using errcode = 'P0001';
    elsif exists (
        select 1 from public.match_comments r where r.id = new.reply_to_id and (r.parent_id = new.parent_id) is not true
    ) then
        raise exception 'reply_to_id must be a reply to the same comment' using errcode = 'P0001';
    end if;
    return new;
end;
$$;

drop trigger if exists match_comments_check_reply on public.match_comments;
create trigger match_comments_check_reply before insert or update of parent_id on public.match_comments
    for each row execute function public.match_comments_check_reply();

-- Keeps reply_count. Changing the parent's row is also what sends the new count to open
-- scorecards. Security definer: deleting a login in Supabase Auth also deletes the user's
-- replies, and Auth's own role has no rights on match_comments.
create or replace function public.match_comments_count_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    change integer := 0;
begin
    if tg_op <> 'DELETE' and new.hidden_at is null then change := change + 1; end if;
    if tg_op <> 'INSERT' and old.hidden_at is null then change := change - 1; end if;
    if change <> 0 then
        update public.match_comments set reply_count = reply_count + change where id = coalesce(new.parent_id, old.parent_id);
    end if;
    return null;
end;
$$;

drop trigger if exists match_comments_count_replies on public.match_comments;
create trigger match_comments_count_replies after insert or delete or update of hidden_at on public.match_comments
    for each row execute function public.match_comments_count_replies();

revoke execute on function public.match_comments_check_reply() from public, anon, authenticated;
revoke execute on function public.match_comments_count_replies() from public, anon, authenticated;
