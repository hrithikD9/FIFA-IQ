-- FIFA-IQ: Community, "People are talking", typing and mentions
-- Run in the Supabase SQL editor after supabase_community_emoji_unread.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it: that one needs it, and the backend from before works with it as well.
-- Who is typing isn't here: that is never stored.

-- 1. A switch for each on /admin -------------------------------------------------------------------------
alter table public.chat_settings add column if not exists talking boolean not null default true;
alter table public.chat_settings add column if not exists typing boolean not null default true;
alter table public.chat_settings add column if not exists mentions boolean not null default true;

-- 2. "People are talking" ----------------------------------------------------------------------------------

-- The newest message in Community when someone was last told, on all their devices.
create table if not exists public.chat_alerts (
    user_id uuid primary key references auth.users (id) on delete cascade,
    last_message_id bigint not null -- no foreign key: the message may be deleted
);

-- General, and the viewer's club rooms, that have messages since this was last asked for them: by others, that they haven't read
-- and everyone can see. The next time starts after these. Nothing while it is switched off for all or by them.
create or replace function public.chat_talking(viewer uuid)
returns table (id bigint, kind text, club_id bigint, name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
    told bigint;
    newest bigint;
begin
    if not exists (select 1 from public.chat_settings s where s.talking)
       or exists (select 1 from public.notification_prefs p where p.user_id = viewer and p.prefs ->> 'community_talking' = 'false') then
        return;
    end if;
    insert into public.chat_alerts (user_id, last_message_id) values (viewer, 0) on conflict (user_id) do nothing;
    -- Locked, so that two pages at the same moment can't both tell them.
    select a.last_message_id into told from public.chat_alerts a where a.user_id = viewer for update;
    select max(m.id) into newest from public.chat_messages m;
    if newest is null or newest <= told then
        return;
    end if;
    return query
        select r.id, r.kind, r.club_id, r.name
        from public.chat_rooms r
        left join public.chat_reads d on d.room_id = r.id and d.user_id = viewer
        cross join lateral (
            select max(m.id) as id from public.chat_messages m
            where m.room_id = r.id and m.id > greatest(told, coalesce(d.last_read_id, 0)) and m.id <= newest
              and m.hidden_at is null and m.user_id is distinct from viewer and m.created_at > now() - interval '30 days'
        ) latest
        where latest.id is not null and r.state <> 'closed'
          and (r.kind = 'general' or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = viewer))
        order by r.kind = 'general' desc, latest.id desc;
    update public.chat_alerts a set last_message_id = newest where a.user_id = viewer;
end;
$$;

-- 3. Only the backend ------------------------------------------------------------------------------------
alter table public.chat_alerts enable row level security; -- no policies
revoke all on public.chat_alerts from anon, authenticated;
grant select, insert, update, delete on public.chat_alerts to service_role;
revoke execute on function public.chat_talking(uuid) from public, anon, authenticated;
grant execute on function public.chat_talking(uuid) to service_role;
