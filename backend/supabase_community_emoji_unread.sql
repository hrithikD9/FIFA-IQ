-- FIFA-IQ: Community, any emoji as a reaction, and unread messages
-- Run in the Supabase SQL editor after supabase_community_one_reaction.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it: that one needs it, and the backend from before works with it as well.

-- 1. Any emoji -----------------------------------------------------------------------------------------
-- The five quick reactions keep their names; any other one is saved as the emoji itself. Which emoji exist is decided by
-- the backend, from a fixed list (data/emoji.txt). Here only: short, no letters, and something else than plain characters.
do $$
begin
    alter table public.chat_reactions drop constraint if exists chat_reactions_emoji_check;
    alter table public.chat_reactions add constraint chat_reactions_emoji_check check (
        emoji in ('ball', 'fire', 'clap', 'laugh', 'wow')
        or (char_length(emoji) <= 16 and octet_length(emoji) > char_length(emoji) and emoji !~ '[A-Za-z<>&\s]')
    );
end;
$$;

-- 2. Unread messages -------------------------------------------------------------------------------------

-- Up to which message someone has read a room, on all their devices. General and match rooms: from when they first opened it.
create table if not exists public.chat_reads (
    room_id bigint not null references public.chat_rooms (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    last_read_id bigint not null, -- no foreign key: the message may be deleted
    primary key (room_id, user_id)
);
create index if not exists idx_chat_reads_user on public.chat_reads (user_id);

-- Joining a room starts at zero, also when they were in it before.
create or replace function public.chat_members_joined()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.chat_reads (room_id, user_id, last_read_id)
    values (new.room_id, new.user_id, coalesce((select max(m.id) from public.chat_messages m where m.room_id = new.room_id), 0))
    on conflict (room_id, user_id) do update set last_read_id = excluded.last_read_id;
    return null;
end;
$$;
drop trigger if exists chat_members_joined on public.chat_members;
create trigger chat_members_joined after insert on public.chat_members
    for each row execute function public.chat_members_joined();

-- Who is in a room already starts at zero too.
insert into public.chat_reads (room_id, user_id, last_read_id)
select c.room_id, c.user_id, coalesce((select max(m.id) from public.chat_messages m where m.room_id = c.room_id), 0)
from public.chat_members c
on conflict (room_id, user_id) do nothing;

-- The unread messages in each room of the viewer's, at most 10 per room: the app shows more than 9 as "9+". Not their own,
-- not hidden ones, and none that are older than 30 days. A club room only while they are in it.
create or replace function public.chat_unread(viewer uuid)
returns table (room_id bigint, kind text, unread bigint)
language sql
stable
security definer
set search_path = ''
as $$
    select r.id, r.kind, (
        select count(*) from (
            select 1 from public.chat_messages m
            where m.room_id = r.id and m.id > d.last_read_id and m.hidden_at is null
              and m.user_id <> viewer and m.created_at > now() - interval '30 days' -- the app's own have no user
            limit 10
        ) n
    )
    from public.chat_reads d join public.chat_rooms r on r.id = d.room_id
    where d.user_id = viewer and r.state <> 'closed' and private.chat_match_over(r.kickoff, r.ended_at) is not true
      and (r.kind <> 'club' or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = viewer));
$$;

-- The viewer has read this room up to this message. Never back to an older one, never past the newest one, and nothing for
-- a club room that they aren't in.
create or replace function public.chat_mark_read(viewer uuid, room bigint, upto bigint)
returns void
language sql
security definer
set search_path = ''
as $$
    insert into public.chat_reads as d (room_id, user_id, last_read_id)
    select r.id, viewer, least(upto, coalesce((select max(m.id) from public.chat_messages m where m.room_id = r.id), 0))
    from public.chat_rooms r
    where r.id = room
      and (r.kind <> 'club' or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = viewer))
    on conflict (room_id, user_id) do update set last_read_id = excluded.last_read_id where d.last_read_id < excluded.last_read_id;
$$;

-- 3. Only the backend ------------------------------------------------------------------------------------
alter table public.chat_reads enable row level security; -- no policies
revoke all on public.chat_reads from anon, authenticated;
grant select, insert, update, delete on public.chat_reads to service_role;
revoke execute on function public.chat_members_joined(), public.chat_unread(uuid), public.chat_mark_read(uuid, bigint, bigint)
    from public, anon, authenticated;
grant execute on function public.chat_unread(uuid), public.chat_mark_read(uuid, bigint, bigint) to service_role;
