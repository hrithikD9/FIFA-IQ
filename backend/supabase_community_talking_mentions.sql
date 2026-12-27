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

-- General, and the viewer's club rooms, that have messages since this was last asked for them: by others, from the last 24 hours, that
-- they haven't read and everyone can see. The next time starts after these. Nothing while it is switched off for all or by them.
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
              and m.hidden_at is null and m.user_id <> viewer and m.created_at > now() - interval '24 hours' -- the app's own have no user
        ) latest
        where latest.id is not null and r.state <> 'closed'
          and (r.kind = 'general' or (r.kind = 'match' and d.room_id is not null and private.chat_match_over(r.kickoff, r.ended_at) is not true)
               or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = viewer))
        order by r.kind = 'general' desc, latest.id desc;
    update public.chat_alerts a set last_message_id = newest where a.user_id = viewer;
end;
$$;

-- 3. Mentions ------------------------------------------------------------------------------------------------

-- In the message's text each mention is one character, U+FFFC. This says who the n-th one is. The row goes with the person's account.
create table if not exists public.chat_mentions (
    message_id bigint not null references public.chat_messages (id) on delete cascade,
    n smallint not null check (n between 1 and 3),
    user_id uuid not null references auth.users (id) on delete cascade,
    primary key (message_id, n)
);
create index if not exists idx_chat_mentions_user on public.chat_mentions (user_id);

-- Who can be mentioned in a room: the 100 others who wrote there last, in the last 30 days, without hidden profiles and messages.
-- It has user ids, as chat_page: the backend must not pass them on.
create or replace function public.chat_writers(viewer uuid, room bigint)
returns table (user_id uuid, user_metadata jsonb, app_metadata jsonb)
language sql
stable
security definer
set search_path = ''
as $$
    select u.id, coalesce(u.raw_user_meta_data, '{}') - 'email' - 'phone', coalesce(u.raw_app_meta_data, '{}')
    from (
        select m.user_id, max(m.id) as last from public.chat_messages m
        where m.room_id = room and m.user_id <> viewer and m.hidden_at is null and m.created_at > now() - interval '30 days'
          and not exists (select 1 from public.hidden_profiles h where h.user_id = m.user_id)
        group by m.user_id
    ) w join auth.users u on u.id = w.user_id
    order by w.last desc
    limit 100;
$$;

-- Who is mentioned in these messages, as they are now.
create or replace function public.chat_mentioned(messages bigint[])
returns table (message_id bigint, n smallint, user_id uuid, user_metadata jsonb, app_metadata jsonb, hidden boolean)
language sql
stable
security definer
set search_path = ''
as $$
    select m.message_id, m.n, u.id, coalesce(u.raw_user_meta_data, '{}') - 'email' - 'phone', coalesce(u.raw_app_meta_data, '{}'),
           exists (select 1 from public.hidden_profiles h where h.user_id = u.id)
    from public.chat_mentions m join auth.users u on u.id = m.user_id
    where m.message_id = any (messages)
    order by m.message_id, m.n;
$$;

-- Saves a message that mentions people (in the order of the text) and tells them, all or nothing. One notification per person and
-- message, only for those who can see the room: Community is open to them, the room isn't closed, and they are in it if it is a
-- club's. `title` and `preview` are the notification's texts.
create or replace function public.chat_post_mentioning(writer uuid, room bigint, message text, people uuid[], title text, preview text)
returns setof public.chat_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
    saved public.chat_messages;
begin
    insert into public.chat_messages (room_id, user_id, body) values (room, writer, message) returning * into saved;
    insert into public.chat_mentions (message_id, n, user_id)
    select saved.id, p.n, p.id from unnest(people) with ordinality p (id, n);
    insert into public.notifications (user_id, kind, title, body, link, dedupe_key)
    select u.id, 'community_mention', title, preview, '/community/' || room, 'mention:' || saved.id
    from auth.users u
    cross join public.chat_settings s
    join public.chat_rooms r on r.id = room and r.state <> 'closed'
    where u.id = any (people) and u.id <> writer
      and case s.visible_to
          when 'everyone' then true
          when 'moderators' then u.raw_app_meta_data ->> 'role' in ('admin', 'moderator') or u.raw_app_meta_data ->> 'is_admin' = 'true'
          else u.raw_app_meta_data ->> 'role' = 'admin' or u.raw_app_meta_data ->> 'is_admin' = 'true'
      end
      and (r.kind <> 'club' or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = u.id))
      and not exists (select 1 from public.notification_prefs p where p.user_id = u.id and p.prefs ->> 'community_mention' = 'false')
    on conflict (user_id, dedupe_key) do nothing;
    return next saved;
end;
$$;

-- The notification goes when the message is deleted, by whoever or whatever deletes it, and when reports hide it.
create or replace function public.chat_mentions_gone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    delete from public.notifications where user_id = old.user_id and dedupe_key = 'mention:' || old.message_id;
    return null;
end;
$$;
drop trigger if exists chat_mentions_gone on public.chat_mentions;
create trigger chat_mentions_gone after delete on public.chat_mentions
    for each row execute function public.chat_mentions_gone();

create or replace function public.chat_mentions_hidden()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    delete from public.notifications n using public.chat_mentions m
    where m.message_id = new.id and n.user_id = m.user_id and n.dedupe_key = 'mention:' || new.id;
    return null;
end;
$$;
drop trigger if exists chat_mentions_hidden on public.chat_messages;
create trigger chat_mentions_hidden after update of hidden_at on public.chat_messages
    for each row when (new.hidden_at is not null and old.hidden_at is null) execute function public.chat_mentions_hidden();

-- 4. Only the backend ------------------------------------------------------------------------------------
alter table public.chat_alerts enable row level security; -- no policies
alter table public.chat_mentions enable row level security; -- no policies
revoke all on public.chat_alerts, public.chat_mentions from anon, authenticated;
grant select, insert, update, delete on public.chat_alerts, public.chat_mentions to service_role;
revoke execute on function public.chat_talking(uuid), public.chat_writers(uuid, bigint), public.chat_mentioned(bigint[]),
    public.chat_post_mentioning(uuid, bigint, text, uuid[], text, text), public.chat_mentions_gone(), public.chat_mentions_hidden()
    from public, anon, authenticated;
grant execute on function public.chat_talking(uuid), public.chat_writers(uuid, bigint), public.chat_mentioned(bigint[]),
    public.chat_post_mentioning(uuid, bigint, text, uuid[], text, text) to service_role;
