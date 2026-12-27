-- FIFA-IQ: Community, match rooms
-- Run in the Supabase SQL editor after supabase_community_talking_mentions.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it: that one needs it, and the backend from before works with it as well.
-- An admin makes the rooms. The backend ends them (services/community_matches.py); chat_clean_up deletes them 24 hours later.

-- 1. Rooms ------------------------------------------------------------------------------------------------
-- `match_key`: which match it is, "fd:<football-data.org match id>", or "own:<club>-<club>:<day>" if an admin set the time. There is one
-- room for each. `about`: the names, logos and colours of both clubs and the competition, as the page shows them; some clubs aren't in our
-- team list. `end_reason`: why it ended, with `ended_at`. The app sets both; `state` is only what admins and moderators chose.
alter table public.chat_rooms add column if not exists match_key text;
alter table public.chat_rooms add column if not exists about jsonb;
alter table public.chat_rooms add column if not exists end_reason text;
create unique index if not exists chat_rooms_match_key on public.chat_rooms (match_key);

-- A match room no longer needs a match id: some cups aren't in the free football data. In one step, so that the rule is never missing.
do $$
begin
    alter table public.chat_rooms drop constraint if exists chat_rooms_kind_columns;
    alter table public.chat_rooms add constraint chat_rooms_kind_columns check (
        case kind
            when 'general' then num_nonnulls(club_id, name, name_key, external_match_id, home_team_id, away_team_id, kickoff, ended_at) = 0
            when 'club' then num_nonnulls(club_id, name) = 1 and num_nonnulls(name, name_key) <> 1
                and num_nonnulls(external_match_id, home_team_id, away_team_id, kickoff, ended_at) = 0
            else num_nonnulls(name, home_team_id, away_team_id, kickoff) = 4 and num_nonnulls(club_id, name_key) = 0
        end
    );
    alter table public.chat_rooms drop constraint if exists chat_rooms_end_reason;
    alter table public.chat_rooms add constraint chat_rooms_end_reason check (
        end_reason is null or (ended_at is not null and end_reason in ('finished', 'postponed', 'cancelled', 'time'))
    );
end;
$$;

-- 2. Invitations --------------------------------------------------------------------------------------------
-- One per person and match, by its key and not by its room: if a room is deleted and made again, nobody who has answered is asked again.
create table if not exists public.chat_match_invites (
    user_id uuid not null references auth.users (id) on delete cascade,
    match_key text not null,
    answer text check (answer in ('join', 'not_now')), -- null: not answered yet
    created_at timestamptz not null default now(),
    primary key (user_id, match_key)
);
create index if not exists idx_chat_match_invites_match on public.chat_match_invites (match_key);

-- Whether someone with this app metadata can see Community now.
create or replace function private.chat_open_to(app_metadata jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
    select case s.visible_to
        when 'everyone' then true
        when 'moderators' then coalesce(app_metadata ->> 'role' in ('admin', 'moderator') or app_metadata ->> 'is_admin' = 'true', false)
        else coalesce(app_metadata ->> 'role' = 'admin' or app_metadata ->> 'is_admin' = 'true', false)
    end
    from public.chat_settings s;
$$;

-- Whether this person is invited to this match room while it is open: their favourite club plays, they can see Community, they haven't
-- switched it off, haven't answered and haven't opened the room. `club` is the id as written in their metadata: people can put anything there.
create or replace function private.chat_match_asks(room public.chat_rooms, viewer uuid, club text, app_metadata jsonb)
returns boolean
language sql
stable
set search_path = ''
as $$
    select room.kind = 'match' and room.state = 'open' and room.ended_at is null and now() < room.kickoff + interval '3 hours 30 minutes'
        and club in (room.home_team_id::text, room.away_team_id::text)
        and private.chat_open_to(app_metadata)
        and not exists (select 1 from public.notification_prefs p where p.user_id = viewer and p.prefs ->> 'community_match_invite' = 'false')
        and not exists (select 1 from public.chat_match_invites i where i.user_id = viewer and i.match_key = room.match_key and i.answer is not null)
        and not exists (select 1 from public.chat_reads d where d.user_id = viewer and d.room_id = room.id);
$$;

-- Invites everyone who is, or only `viewer`. Who has the invitation and its notification keeps them as they are. `seen`: their page is about
-- to ask by itself, so the notification doesn't pop up on top of it.
create or replace function private.chat_match_invite(room bigint, viewer uuid default null, seen boolean default false)
returns void
language sql
set search_path = ''
as $$
    with asked as (
        select u.id, r.match_key, r.name, r.kickoff, r.about
        from public.chat_rooms r join auth.users u on viewer is null or u.id = viewer
        where r.id = room and private.chat_match_asks(r, u.id, (u.raw_user_meta_data #> '{favorites,club,id}')::text, u.raw_app_meta_data)
    ), saved as (
        insert into public.chat_match_invites (user_id, match_key) select a.id, a.match_key from asked a on conflict (user_id, match_key) do nothing
    )
    insert into public.notifications (user_id, kind, title, body, link, data, dedupe_key, read_at)
    select a.id, 'community_match_invite', a.name, 'Join the chat?', '/community/' || room,
           jsonb_build_object('room_id', room, 'kickoff', a.kickoff, 'home', a.about -> 'home', 'away', a.about -> 'away'),
           'match_invite:' || room, case when seen then now() end
    from asked a
    on conflict (user_id, dedupe_key) do nothing;
$$;

-- What the page asks someone when it opens: the invitation to the match that starts first, if they have an open one. They get it now if they
-- didn't have it yet.
create or replace function public.chat_match_question(viewer uuid)
returns table (room_id bigint, name text, kickoff timestamptz, about jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
    first public.chat_rooms;
begin
    select r.* into first from public.chat_rooms r join auth.users u on u.id = viewer
    where r.kind = 'match' and private.chat_match_asks(r, u.id, (u.raw_user_meta_data #> '{favorites,club,id}')::text, u.raw_app_meta_data) order by r.kickoff, r.id limit 1;
    if first.id is null then
        return;
    end if;
    perform private.chat_match_invite(first.id, viewer, true);
    return query select first.id, first.name, first.kickoff, first.about;
end;
$$;

-- Saves the answer, also in the notification. "Not now" doesn't undo a "join" from another page.
create or replace function public.chat_match_answer(viewer uuid, room bigint, reply text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.chat_match_invites i set answer = reply from public.chat_rooms r
    where r.id = room and r.kind = 'match' and i.match_key = r.match_key and i.user_id = viewer and (i.answer is null or (i.answer = 'not_now' and reply = 'join'));
    if found then
        update public.notifications n set read_at = coalesce(n.read_at, now()), data = n.data || jsonb_build_object('answer', reply)
        where n.user_id = viewer and n.dedupe_key = 'match_invite:' || room;
    end if;
end;
$$;

-- Opening the room for the first time, also from the list, answers the invitation: they are in.
create or replace function public.chat_match_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.chat_match_answer(new.user_id, new.room_id, 'join');
    return null;
end;
$$;
drop trigger if exists chat_match_opened on public.chat_reads;
create trigger chat_match_opened after insert on public.chat_reads
    for each row execute function public.chat_match_opened();

-- 3. Making, ending and deleting ------------------------------------------------------------------------------

-- Makes the room, invites both clubs' fans and says it in General, all or nothing. Refused if the match, or one between the same clubs that isn't
-- over, has a room.
create or replace function public.chat_match_create(room_name text, key text, match_id bigint, home bigint, away bigint, starts timestamptz, details jsonb, message text)
returns table (room_id bigint, message_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
declare
    new_room bigint;
    said bigint;
begin
    perform pg_advisory_xact_lock(hashtextextended('chat_match_create', 0)); -- one at a time
    -- One that is over can still be there, for a reported message. It doesn't stand in the way of a new one.
    update public.chat_rooms r set match_key = null, external_match_id = null
    where r.kind = 'match' and r.match_key is not null and private.chat_match_over(r.kickoff, r.ended_at);
    if exists (
        select 1 from public.chat_rooms r
        where r.kind = 'match' and (r.match_key = key or r.external_match_id = match_id
            or (r.ended_at is null and r.match_key is not null and home in (r.home_team_id, r.away_team_id) and away in (r.home_team_id, r.away_team_id)))
    ) then
        raise exception 'room exists: this match has a room' using errcode = 'P0001';
    end if;
    insert into public.chat_rooms (kind, name, match_key, external_match_id, home_team_id, away_team_id, kickoff, about)
    values ('match', room_name, key, match_id, home, away, starts, details) returning id into new_room;
    insert into public.chat_messages (room_id, body, data, dedupe_key)
    select r.id, message, jsonb_build_object('room_id', new_room), 'match_room:' || new_room from public.chat_rooms r where r.kind = 'general'
    returning id into said;
    perform private.chat_match_invite(new_room);
    delete from public.chat_match_invites i
    where i.created_at < now() - interval '90 days' and not exists (select 1 from public.chat_rooms r where r.match_key = i.match_key);
    return query select new_room, said;
end;
$$;

-- For a mistake: deletes the room with its messages, its invitations' notifications, and what the app said about it in General. Returns that
-- message, for open pages.
create or replace function public.chat_match_delete(room bigint)
returns table (room_id bigint, message_id bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
    return query delete from public.chat_messages m where m.dedupe_key = 'match_room:' || room returning m.room_id, m.id;
    delete from public.chat_rooms r where r.id = room and r.kind = 'match';
end;
$$;

-- When the match is over, open invitations go away; when the room is deleted, by whatever deletes it, all of them. A new kick-off time is
-- shown on them too.
create or replace function public.chat_match_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        delete from public.notifications n where n.kind = 'community_match_invite' and n.dedupe_key = 'match_invite:' || old.id;
    elsif new.ended_at is not null then
        delete from public.notifications n where n.kind = 'community_match_invite' and n.dedupe_key = 'match_invite:' || new.id and n.data ->> 'answer' is null;
    else
        update public.notifications n set data = n.data || jsonb_build_object('kickoff', new.kickoff) where n.kind = 'community_match_invite' and n.dedupe_key = 'match_invite:' || new.id;
    end if;
    return null;
end;
$$;
drop trigger if exists chat_match_changed on public.chat_rooms;
create trigger chat_match_changed after update of ended_at, kickoff on public.chat_rooms
    for each row when (new.kind = 'match' and (new.ended_at is distinct from old.ended_at or new.kickoff <> old.kickoff)) execute function public.chat_match_changed();
drop trigger if exists chat_match_deleted on public.chat_rooms;
create trigger chat_match_deleted after delete on public.chat_rooms
    for each row when (old.kind = 'match') execute function public.chat_match_changed();
-- Found by it alone, without the user, in the functions above.
create index if not exists idx_notifications_match_invite on public.notifications (dedupe_key) where kind = 'community_match_invite';

-- For /admin: how many were invited to each match room, and what they answered.
create or replace function public.chat_match_numbers()
returns table (room_id bigint, invited bigint, joined bigint, not_now bigint)
language sql
stable
security definer
set search_path = ''
as $$
    select r.id, count(i.user_id), count(*) filter (where i.answer = 'join'), count(*) filter (where i.answer = 'not_now')
    from public.chat_rooms r left join public.chat_match_invites i on i.match_key = r.match_key
    where r.kind = 'match'
    group by r.id;
$$;

-- 4. The app's own messages, and match rooms, in what was there already -----------------------------------------
-- A message from the app itself counts neither as unread nor as "people are talking". A match room counts as General does for unread messages,
-- but in "people are talking" too only once someone has opened it. The older files have the same functions, so re-running those changes nothing.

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

-- 5. Only the backend ------------------------------------------------------------------------------------
alter table public.chat_match_invites enable row level security; -- no policies
revoke all on public.chat_match_invites from anon, authenticated;
grant select, insert, update, delete on public.chat_match_invites to service_role;
revoke execute on function private.chat_open_to(jsonb), private.chat_match_asks(public.chat_rooms, uuid, text, jsonb), private.chat_match_invite(bigint, uuid, boolean),
    public.chat_match_question(uuid), public.chat_match_answer(uuid, bigint, text), public.chat_match_opened(),
    public.chat_match_create(text, text, bigint, bigint, bigint, timestamptz, jsonb, text), public.chat_match_delete(bigint), public.chat_match_changed(),
    public.chat_match_numbers(), public.chat_unread(uuid), public.chat_talking(uuid)
    from public, anon, authenticated;
grant execute on function public.chat_match_question(uuid), public.chat_match_answer(uuid, bigint, text),
    public.chat_match_create(text, text, bigint, bigint, bigint, timestamptz, jsonb, text), public.chat_match_delete(bigint), public.chat_match_numbers(),
    public.chat_unread(uuid), public.chat_talking(uuid) to service_role;

-- 6. The check: shown when the file has run. Every row should say OK. ------------------------------------------
select case when ok then 'OK' else 'WRONG' end as result, what
from (values
    ((select count(*) = 3 from information_schema.columns where table_schema = 'public' and table_name = 'chat_rooms' and column_name in ('match_key', 'about', 'end_reason')),
        'a match room knows its match, its clubs and why it ended'),
    ((select count(*) = 1 from pg_constraint where conrelid = 'public.chat_rooms'::regclass and conname = 'chat_rooms_kind_columns' and convalidated
        and pg_get_constraintdef(oid) like '%num_nonnulls(name, home_team_id, away_team_id, kickoff) = 4%'), 'a match room can do without a match id'),
    ((select count(*) = 1 from pg_index where indexrelid = to_regclass('public.chat_rooms_match_key') and indisunique and indisvalid), 'one room for each match'),
    ((select relrowsecurity from pg_class where oid = to_regclass('public.chat_match_invites')) and not has_table_privilege('anon', 'public.chat_match_invites', 'select')
        and not has_table_privilege('authenticated', 'public.chat_match_invites', 'select') and has_table_privilege('service_role', 'public.chat_match_invites', 'select'),
        'the invitations are for the backend only'),
    ((select count(*) = 7 and bool_and(has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('chat_match_question', 'chat_match_answer', 'chat_match_create', 'chat_match_delete', 'chat_match_numbers', 'chat_unread', 'chat_talking')),
        'the functions (7) are for the backend only'),
    ((select count(*) = 3 from pg_trigger where tgenabled <> 'D' and tgname in ('chat_match_opened', 'chat_match_changed', 'chat_match_deleted')), 'invitations go when the match does (3 triggers)'),
    ((select count(*) = 2 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('chat_unread', 'chat_talking') and prosrc like '%m.user_id <> viewer%'),
        'the app''s own messages don''t count as unread or talking'),
    ((select count(*) = 1 from public.chat_rooms where kind = 'general'), 'the General room is there')
) checks (ok, what);
