-- FIFA-IQ: Community (chat rooms)
-- Run in the Supabase SQL editor after supabase_fan_card.sql. Safe to re-run: it changes no rooms, messages or settings.
--
-- Only the backend (service role) reads and writes these tables. Browsers get new messages through
-- private Realtime channels, and private.chat_can_listen() decides who may listen to which room.
-- Everything starts for admins only.

-- 1. Tables ------------------------------------------------------------------------------------------

-- One row: who can see Community.
create table if not exists public.chat_settings (
    id boolean primary key default true check (id),
    visible_to text not null default 'admins' check (visible_to in ('admins', 'moderators', 'everyone'))
);
insert into public.chat_settings default values on conflict (id) do nothing;

-- One General room, one room per club, one per match. A club in our team list has a club_id and no name (the app
-- looks it up); its row is made when it is first needed. A club that was asked for has a name and no club_id.
create table if not exists public.chat_rooms (
    id bigint generated always as identity primary key,
    kind text not null check (kind in ('general', 'club', 'match')),
    state text not null default 'open' check (state in ('open', 'read_only', 'closed')),
    -- The name of its Realtime channel is "room:" and this. It changes when someone may no longer listen: see part 3.
    channel uuid not null default gen_random_uuid(),
    club_id bigint unique,           -- football-data.org team id
    name text check (char_length(name) between 2 and 120),
    name_key text unique,            -- the name in one form (made by the backend), so a club asked for has one room
    external_match_id bigint unique, -- football-data.org match id
    home_team_id bigint,
    away_team_id bigint,
    kickoff timestamptz,
    ended_at timestamptz,            -- when a match room became read-only after full time
    created_at timestamptz not null default now(),
    constraint chat_rooms_kind_columns check (
        case kind
            when 'general' then num_nonnulls(club_id, name, name_key, external_match_id, home_team_id, away_team_id, kickoff, ended_at) = 0
            when 'club' then num_nonnulls(club_id, name) = 1 and num_nonnulls(name, name_key) <> 1
                and num_nonnulls(external_match_id, home_team_id, away_team_id, kickoff, ended_at) = 0
            else num_nonnulls(name, external_match_id, home_team_id, away_team_id, kickoff) = 5 and num_nonnulls(club_id, name_key) = 0
        end
    )
);
create unique index if not exists idx_chat_rooms_one_general on public.chat_rooms (kind) where kind = 'general';
insert into public.chat_rooms (kind) values ('general') on conflict (kind) where kind = 'general' do nothing;

-- Who joined which club room. General and match rooms have no members: they are for everyone.
create table if not exists public.chat_members (
    room_id bigint not null references public.chat_rooms (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    joined_at timestamptz not null default now(),
    primary key (room_id, user_id)
);
create index if not exists idx_chat_members_user on public.chat_members (user_id);

-- No user_id: a message from the app itself, such as "these matches have kicked off".
create table if not exists public.chat_messages (
    id bigint generated always as identity primary key,
    room_id bigint not null references public.chat_rooms (id) on delete cascade,
    user_id uuid references auth.users (id) on delete cascade,
    body text not null,
    data jsonb not null default '{}', -- the app's own messages: which rooms they link to
    dedupe_key text unique,           -- the app's own messages: the same one is never posted twice
    hidden_at timestamptz,            -- set at the third report, until a moderator decides
    created_at timestamptz not null default now(),
    constraint chat_messages_body check (body ~ '\S' and char_length(body) <= case when user_id is null then 1000 else 300 end)
);
create index if not exists idx_chat_messages_room on public.chat_messages (room_id, id desc);
create index if not exists idx_chat_messages_user on public.chat_messages (user_id);
create index if not exists idx_chat_messages_created on public.chat_messages (created_at);

create table if not exists public.chat_reactions (
    message_id bigint not null references public.chat_messages (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    emoji text not null check (emoji in ('ball', 'fire', 'clap', 'laugh', 'wow')),
    created_at timestamptz not null default now(),
    primary key (message_id, user_id, emoji)
);
create index if not exists idx_chat_reactions_user on public.chat_reactions (user_id);

create table if not exists public.chat_reports (
    message_id bigint not null references public.chat_messages (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (message_id, user_id)
);
create index if not exists idx_chat_reports_user on public.chat_reports (user_id);

-- The one invitation per person and favourite club. The notification and the question in the app both show this row.
create table if not exists public.chat_invites (
    user_id uuid not null references auth.users (id) on delete cascade,
    club_id bigint not null,
    answer text check (answer in ('join', 'not_now')), -- null: not answered yet
    created_at timestamptz not null default now(),
    primary key (user_id, club_id)
);

-- "Request a community": one row per person who asks. Admins see them together by name_key.
create table if not exists public.chat_requests (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    name text not null check (char_length(name) between 2 and 60),
    name_key text not null check (name_key <> ''),
    decision text check (decision in ('approved', 'declined')), -- null: open
    created_at timestamptz not null default now()
);
create unique index if not exists idx_chat_requests_one_open on public.chat_requests (user_id, name_key) where decision is null;
create index if not exists idx_chat_requests_open on public.chat_requests (name_key) where decision is null;

-- The moderation log also covers rooms and messages. comment_text keeps a message's text, as for comments.
alter table public.moderation_log add column if not exists chat_message_id bigint; -- no foreign key: the entry outlives the message
alter table public.moderation_log add column if not exists room_name text;

-- 2. Rules, whatever the backend does ------------------------------------------------------------------
-- The trigger functions are security definer: deleting a login in Supabase Auth also deletes the person's
-- rows here, and Auth's own role has no rights on these tables.

-- Only club rooms that aren't closed can be joined, and at most 3 per person. One join at a time per person,
-- so two at the same moment can't both be the third.
create or replace function public.chat_members_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if exists (select 1 from public.chat_rooms r where r.id = new.room_id and (r.kind <> 'club' or r.state = 'closed')) then
        raise exception 'not joinable: only open club rooms can be joined' using errcode = 'P0001';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('chat_members:' || new.user_id, 0));
    if (select count(*) from public.chat_members m where m.user_id = new.user_id and m.room_id <> new.room_id) >= 3 then
        raise exception 'too many rooms: at most 3 club rooms per person' using errcode = 'P0001';
    end if;
    return new;
end;
$$;
drop trigger if exists chat_members_check on public.chat_members;
create trigger chat_members_check before insert or update on public.chat_members
    for each row execute function public.chat_members_check();

-- Nobody reacts to or reports their own message, or one from the app.
create or replace function public.chat_refuse_own()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if exists (select 1 from public.chat_messages m where m.id = new.message_id and (m.user_id is null or m.user_id = new.user_id)) then
        raise exception 'own message: only for messages by other people' using errcode = 'P0001';
    end if;
    return new;
end;
$$;
drop trigger if exists chat_reactions_refuse_own on public.chat_reactions;
create trigger chat_reactions_refuse_own before insert or update on public.chat_reactions
    for each row execute function public.chat_refuse_own();
drop trigger if exists chat_reports_refuse_own on public.chat_reports;
create trigger chat_reports_refuse_own before insert or update on public.chat_reports
    for each row execute function public.chat_refuse_own();

-- The third report hides a message; it shows again once its reports are cleared. As for comments.
create or replace function public.chat_reports_hide()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        -- One at a time per message, so reports sent at the same moment are all counted.
        perform 1 from public.chat_messages where id = new.message_id for no key update;
        if (select count(*) from public.chat_reports where message_id = new.message_id) >= 3 then
            update public.chat_messages set hidden_at = now() where id = new.message_id and hidden_at is null;
        end if;
    elsif not exists (select 1 from public.chat_reports where message_id = old.message_id) then
        update public.chat_messages set hidden_at = null where id = old.message_id and hidden_at is not null;
    end if;
    return null;
end;
$$;
drop trigger if exists chat_reports_hide on public.chat_reports;
create trigger chat_reports_hide after insert or delete on public.chat_reports
    for each row execute function public.chat_reports_hide();

-- 3. Who may listen ------------------------------------------------------------------------------------
-- Realtime asks the policy below when a browser joins a channel and when its sign-in is renewed (up to an hour
-- later), not for every message. So when someone may no longer listen, the room also moves to a new channel at once:
-- the backend sends only to the current one, and joining that asks the policy again. Triggers do it, so that no
-- code path can forget it.

-- Moves one room, or all of them, to a new channel. The backend calls it too, when someone is no longer a moderator.
create or replace function public.chat_move_channels(room bigint default null)
returns void
language sql
security definer
set search_path = ''
as $$
    update public.chat_rooms set channel = gen_random_uuid() where room is null or id = room;
$$;

create or replace function public.chat_members_left()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.chat_move_channels(old.room_id);
    return null;
end;
$$;
drop trigger if exists chat_members_left on public.chat_members;
create trigger chat_members_left after delete on public.chat_members
    for each row execute function public.chat_members_left();

create or replace function public.chat_rooms_closed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    new.channel := gen_random_uuid();
    return new;
end;
$$;
drop trigger if exists chat_rooms_closed on public.chat_rooms;
create trigger chat_rooms_closed before update of state on public.chat_rooms
    for each row when (new.state = 'closed' and old.state <> 'closed') execute function public.chat_rooms_closed();

create or replace function public.chat_settings_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform public.chat_move_channels();
    return null;
end;
$$;
drop trigger if exists chat_settings_changed on public.chat_settings;
create trigger chat_settings_changed after update of visible_to on public.chat_settings
    for each row when (new.visible_to <> old.visible_to) execute function public.chat_settings_changed();

-- In a schema the API doesn't expose.
create schema if not exists private;
grant usage on schema private to authenticated;

-- Whether a match room is gone: 24 hours after it became read-only. If the server slept through full time,
-- that counts from 3.5 hours after kick-off. Null for other rooms.
create or replace function private.chat_match_over(kickoff timestamptz, ended_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
    select coalesce(ended_at, kickoff + interval '3 hours 30 minutes') + interval '24 hours' < now();
$$;

-- Whether the signed-in user may listen to this channel now. Roles come from the account as it is, not from the
-- sign-in token, which can be an hour old.
create or replace function private.chat_can_listen(topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from auth.users u
        cross join lateral (
            select case
                when u.raw_app_meta_data ->> 'role' = 'admin' or u.raw_app_meta_data ->> 'is_admin' = 'true' then 2
                when u.raw_app_meta_data ->> 'role' = 'moderator' then 1
                else 0
            end as rank
        ) person
        cross join public.chat_settings s
        join public.chat_rooms r on 'room:' || r.channel = topic
        where u.id = auth.uid()
          and person.rank >= case s.visible_to when 'everyone' then 0 when 'moderators' then 1 else 2 end
          and r.state <> 'closed'
          and private.chat_match_over(r.kickoff, r.ended_at) is not true
          and (
              r.kind <> 'club' or person.rank > 0
              or exists (select 1 from public.chat_members m where m.room_id = r.id and m.user_id = u.id)
          )
    );
$$;

-- Listening only: with no policy for insert, browsers can't send anything to a private channel. Notifications and
-- comments don't use private channels, so this changes nothing for them.
drop policy if exists "chat_listen" on realtime.messages;
create policy "chat_listen" on realtime.messages
    for select to authenticated
    using (extension = 'broadcast' and (select private.chat_can_listen((select realtime.topic()))));

-- 4. For the backend: several answers in one request -----------------------------------------------------

-- Every room that has a row, without match rooms that are over. The backend decides who sees which.
create or replace function public.chat_room_list()
returns table (
    id bigint, kind text, state text, channel uuid, club_id bigint, name text, external_match_id bigint,
    home_team_id bigint, away_team_id bigint, kickoff timestamptz, ended_at timestamptz, members bigint, last_message_id bigint
)
language sql
stable
security definer
set search_path = ''
as $$
    select r.id, r.kind, r.state, r.channel, r.club_id, r.name, r.external_match_id,
           r.home_team_id, r.away_team_id, r.kickoff, r.ended_at,
           (select count(*) from public.chat_members m where m.room_id = r.id),
           (select m.id from public.chat_messages m where m.room_id = r.id and m.hidden_at is null order by m.id desc limit 1)
    from public.chat_rooms r
    where private.chat_match_over(r.kickoff, r.ended_at) is not true;
$$;

-- The latest messages in a room, newest first, or those before a message; with their reactions, the viewer's own
-- ones, and what the backend needs for the authors' names and photos. A hidden message only for its author and for
-- moderators, who also get the number of reports. It has user ids: the backend must not pass them on.
create or replace function public.chat_page(viewer uuid, room bigint, moderator boolean default false, before bigint default null, page integer default 50)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    with shown as (
        select m.*
        from public.chat_messages m
        where m.room_id = room
          and (before is null or m.id < before)
          and (m.hidden_at is null or m.user_id = viewer or moderator)
          and m.created_at > now() - interval '30 days'
        order by m.id desc
        limit least(page, 100)
    )
    select jsonb_build_object(
        'messages', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'id', s.id, 'user_id', s.user_id, 'body', s.body, 'data', s.data, 'created_at', s.created_at, 'hidden_at', s.hidden_at,
                'reactions', (
                    select coalesce(jsonb_object_agg(e.emoji, e.n), '{}')
                    from (select x.emoji, count(*) as n from public.chat_reactions x where x.message_id = s.id group by x.emoji) e
                ),
                'mine', (
                    select coalesce(jsonb_agg(x.emoji order by x.emoji), '[]')
                    from public.chat_reactions x where x.message_id = s.id and x.user_id = viewer
                ),
                'reports', case when moderator then (select count(*) from public.chat_reports p where p.message_id = s.id) end
            ) order by s.id desc), '[]')
            from shown s
        ),
        'authors', (
            select coalesce(jsonb_object_agg(u.id, jsonb_build_object(
                'user_metadata', coalesce(u.raw_user_meta_data, '{}') - 'email' - 'phone',
                'app_metadata', coalesce(u.raw_app_meta_data, '{}'),
                'hidden', exists (select 1 from public.hidden_profiles h where h.user_id = u.id)
            )), '{}')
            from auth.users u where u.id in (select s.user_id from shown s)
        )
    );
$$;

-- Whose club is whose: each person with their favourite club, and with the clubs whose rooms they are in. For
-- match rooms: which matches get one, and who hears about it. People can write anything into their own
-- metadata, so only a whole number counts as a club, as in the backend.
create or replace function public.chat_club_fans()
returns table (club_id bigint, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
    select f.club_id, f.user_id
    from (
        select case when c.id::text ~ '^[1-9][0-9]{0,17}$' then c.id::text::bigint end as club_id, c.user_id
        from (select u.id as user_id, u.raw_user_meta_data #> '{favorites,club,id}' as id from auth.users u) c
    ) f
    where f.club_id is not null
    union
    select r.club_id, m.user_id
    from public.chat_members m join public.chat_rooms r on r.id = m.room_id
    where r.club_id is not null;
$$;

-- Deletes messages after 30 days and match rooms when they are over. A reported message in such a room stays for
-- the moderators until they decide, at most those 30 days; its room goes after that. Returns what it deleted.
create or replace function public.chat_clean_up()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    old_messages integer;
    match_messages integer;
    match_rooms integer;
begin
    delete from public.chat_messages where created_at <= now() - interval '30 days';
    get diagnostics old_messages = row_count;
    delete from public.chat_messages m using public.chat_rooms r
    where r.id = m.room_id and private.chat_match_over(r.kickoff, r.ended_at)
      and not exists (select 1 from public.chat_reports p where p.message_id = m.id);
    get diagnostics match_messages = row_count;
    delete from public.chat_rooms r
    where private.chat_match_over(r.kickoff, r.ended_at)
      and not exists (select 1 from public.chat_messages m where m.room_id = r.id);
    get diagnostics match_rooms = row_count;
    return jsonb_build_object('messages', old_messages + match_messages, 'match_rooms', match_rooms);
end;
$$;

-- 5. Only the backend ------------------------------------------------------------------------------------
do $$
declare
    t text;
    f regprocedure;
begin
    foreach t in array array['chat_settings', 'chat_rooms', 'chat_members', 'chat_messages', 'chat_reactions', 'chat_reports', 'chat_invites', 'chat_requests'] loop
        execute format('alter table public.%I enable row level security', t); -- no policies
        execute format('revoke all on public.%I from anon, authenticated', t);
        execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end loop;
    foreach f in array array[
        'public.chat_members_check()', 'public.chat_refuse_own()', 'public.chat_reports_hide()', 'public.chat_members_left()',
        'public.chat_rooms_closed()', 'public.chat_settings_changed()', 'public.chat_move_channels(bigint)', 'public.chat_room_list()',
        'public.chat_page(uuid, bigint, boolean, bigint, integer)', 'public.chat_club_fans()', 'public.chat_clean_up()',
        'private.chat_match_over(timestamptz, timestamptz)', 'private.chat_can_listen(text)'
    ]::regprocedure[] loop
        execute format('revoke execute on function %s from public, anon, authenticated', f);
    end loop;
end;
$$;
grant execute on function public.chat_move_channels(bigint), public.chat_room_list(), public.chat_page(uuid, bigint, boolean, bigint, integer),
    public.chat_club_fans(), public.chat_clean_up() to service_role;
grant execute on function private.chat_can_listen(text) to authenticated;
