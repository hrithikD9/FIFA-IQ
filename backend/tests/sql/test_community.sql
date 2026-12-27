-- FIFA-IQ: Community (supabase_community.sql): who can read, join, listen, react and report, and the clean-up.
-- With supabase_community_one_reaction.sql. Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
/** The error of a statement run as this role ("P0001 too many rooms"), or "none". */
create function pg_temp.error_as(who text, statement text) returns text language plpgsql as $$
begin
    execute format('set local role %I', who);
    execute statement;
    reset role;
    return 'none';
exception when others then return sqlstate || ' ' || split_part(sqlerrm, ':', 1); -- also undoes the role
end $$;

-- 1 admin, 2 admin marked the older way, 3 moderator, 4 to 9 fans.
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('c0000000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
select pg_temp.u(n), 'chat' || n || '@example.invalid',
       case n when 1 then '{"role": "admin"}' when 2 then '{"is_admin": true}' when 3 then '{"role": "moderator"}' else '{}' end::jsonb,
       jsonb_build_object('full_name', 'Fan ' || n, 'email', 'chat' || n || '@example.invalid', 'phone', '123')
from generate_series(1, 9) n;

-- What a new database starts with. Checked before the test changes anything.
select pg_temp.expect((select array_agg(visible_to) from public.chat_settings) = array['admins'], 'Community should start for admins only') \g /dev/null
select pg_temp.expect((select count(*) = 1 and bool_and(state = 'open') from public.chat_rooms where kind = 'general'), 'there should be one open General room') \g /dev/null

create temp table room (key text primary key, id bigint);
grant select on room to service_role;
with made as (
    insert into public.chat_rooms (kind, club_id, name, name_key) values
        ('club', -81, null, null), ('club', -5, null, null), ('club', -86, null, null), ('club', -64, null, null), ('club', null, 'Abahani Limited', 'abahani limited')
    returning id, club_id
) insert into room select coalesce(club_id::text, 'abahani'), id from made;
with made as (
    insert into public.chat_rooms (kind, name, external_match_id, home_team_id, away_team_id, kickoff)
    values ('match', 'A vs B', -1, -81, -86, now()) returning id
) insert into room select 'match', id from made;
insert into room select 'general', id from public.chat_rooms where kind = 'general';
create function pg_temp.room(k text) returns bigint language sql stable as $$ select id from room where key = k $$;
create function pg_temp.channel(k text) returns uuid language sql stable as $$ select channel from public.chat_rooms where id = pg_temp.room(k) $$;

-- 1. Browsers can use nothing, the backend everything -------------------------------------------------------
select pg_temp.expect(pg_temp.error_as(who, statement) like '42501%', who || ' was allowed: ' || statement)
from unnest(array['anon', 'authenticated']) who,
     unnest(array['settings', 'rooms', 'members', 'messages', 'reactions', 'reports', 'invites', 'requests', 'reads', 'alerts', 'mentions']) t,
     unnest(array[
         'select 1 from public.chat_' || t, 'delete from public.chat_' || t, 'truncate public.chat_' || t, 'insert into public.chat_' || t || ' default values'
     ]) statement \g /dev/null
select pg_temp.expect(pg_temp.error_as(who, statement) like '42501%', who || ' was allowed: ' || statement)
from unnest(array['anon', 'authenticated']) who,
     unnest(array[
         'update public.chat_settings set visible_to = ''everyone''', 'select public.chat_move_channels()', 'select public.chat_room_list()',
         'select public.chat_page(null, 1)', 'select public.chat_club_fans()', 'select public.chat_clean_up()'
     ]) statement \g /dev/null
select pg_temp.expect(relrowsecurity, relname || ' has no row-level security') from pg_class where relname like 'chat\_%' and relkind = 'r' \g /dev/null
select pg_temp.expect((select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname like 'chat\_%' and relkind = 'r') = 11, 'eleven tables') \g /dev/null
select pg_temp.expect(pg_temp.error_as('service_role', 'select 1 from public.chat_' || t) = 'none', 'the backend can''t read ' || t)
from unnest(array['settings', 'rooms', 'members', 'messages', 'reactions', 'reports', 'invites', 'requests', 'reads', 'alerts', 'mentions']) t \g /dev/null

-- 2. Rooms ----------------------------------------------------------------------------------------------------
select pg_temp.expect(pg_temp.error_as('service_role', statement) like code || '%', 'allowed, or another error: ' || statement)
from (values
    ('23505', 'insert into public.chat_rooms (kind) values (''general'')'),
    ('23505', 'insert into public.chat_rooms (kind, club_id) values (''club'', -81)'),
    ('23505', 'insert into public.chat_rooms (kind, name, name_key) values (''club'', ''ABAHANI limited'', ''abahani limited'')'),
    ('23505', 'insert into public.chat_rooms (kind, name, external_match_id, home_team_id, away_team_id, kickoff) values (''match'', ''A vs B'', -1, 1, 2, now())'),
    ('23514', 'insert into public.chat_rooms (kind) values (''club'')'),
    ('23514', 'insert into public.chat_rooms (kind, club_id, name, name_key) values (''club'', -9, ''Both'', ''both'')'),
    ('23514', 'insert into public.chat_rooms (kind, name) values (''club'', ''No key'')'),
    ('23514', 'insert into public.chat_rooms (kind, name, external_match_id) values (''match'', ''No teams'', -2)'),
    ('23514', 'insert into public.chat_settings (id) values (false)'),
    ('23514', 'update public.chat_settings set visible_to = ''nobody'' where id')
) t (code, statement) \g /dev/null

-- 3. Joining: club rooms only, three per person ----------------------------------------------------------------
insert into public.chat_members (user_id, room_id) select pg_temp.u(4), pg_temp.room(k) from unnest(array['-81', '-5', '-86']) k;
create function pg_temp.join_as(n int, k text) returns text language sql as
$$ select pg_temp.error_as('service_role', format('insert into public.chat_members (user_id, room_id) values (%L, %s) on conflict do nothing', pg_temp.u(n), pg_temp.room(k))) $$;
select pg_temp.expect(pg_temp.join_as(4, '-64') = 'P0001 too many rooms', 'a fourth room') \g /dev/null
select pg_temp.expect(pg_temp.join_as(4, '-81') = 'none', 'joining again should change nothing') \g /dev/null
select pg_temp.expect(pg_temp.join_as(5, k) = 'P0001 not joinable', 'joined ' || k) from unnest(array['general', 'match']) k \g /dev/null
delete from public.chat_members where user_id = pg_temp.u(4) and room_id = pg_temp.room('-86');
select pg_temp.expect(pg_temp.join_as(4, 'abahani') = 'none', 'a swap') \g /dev/null

-- 4. Listening --------------------------------------------------------------------------------------------------
/** What Realtime lets this person do on a channel: it reads and writes a row as them. "r": hear messages, "p": presence, "w": send. */
create function pg_temp.may(n int, topic text) returns text language plpgsql as $$
declare
    result text := '';
begin
    insert into realtime.messages (topic, extension) values (topic, 'broadcast'), (topic, 'presence');
    perform set_config('request.jwt.claim.sub', coalesce(pg_temp.u(n)::text, ''), true), set_config('realtime.topic', topic, true);
    execute format('set local role %I', case when n is null then 'anon' else 'authenticated' end);
    if exists (select 1 from realtime.messages m where m.topic = may.topic and extension = 'broadcast') then result := result || 'r'; end if;
    if exists (select 1 from realtime.messages m where m.topic = may.topic and extension = 'presence') then result := result || 'p'; end if;
    begin
        insert into realtime.messages (topic, extension) values (topic, 'broadcast');
        result := result || 'w';
    exception when insufficient_privilege then null;
    end;
    reset role;
    return result;
end $$;
/** The people (0 is a visitor) who may listen to a room now, such as "134". Nobody may ever send. */
create function pg_temp.listeners(k text) returns text language plpgsql as $$
declare
    found text := '';
    can text;
begin
    for n in 0..5 loop
        can := pg_temp.may(nullif(n, 0), 'room:' || pg_temp.channel(k));
        perform pg_temp.expect(can in ('', 'r'), 'more than listening: ' || can);
        if can = 'r' then found := found || n; end if;
    end loop;
    return found;
end $$;
create function pg_temp.everywhere() returns text language sql as
$$ select concat_ws(' ', pg_temp.listeners('general'), pg_temp.listeners('match'), pg_temp.listeners('-81')) $$;

-- Fan 4 is in room -81, fan 5 only in another one.
insert into public.chat_members (user_id, room_id) values (pg_temp.u(5), pg_temp.room('-64'));
select pg_temp.expect(pg_temp.everywhere() = '12 12 12', 'for admins only: ' || pg_temp.everywhere()) \g /dev/null
update public.chat_settings set visible_to = 'moderators' where id;
select pg_temp.expect(pg_temp.everywhere() = '123 123 123', 'for admins and moderators: ' || pg_temp.everywhere()) \g /dev/null
update public.chat_settings set visible_to = 'everyone' where id;
select pg_temp.expect(pg_temp.everywhere() = '12345 12345 1234', 'for everyone: ' || pg_temp.everywhere()) \g /dev/null

-- Read-only still can be heard, closed not, also not by admins.
update public.chat_rooms set state = 'read_only' where id in (pg_temp.room('-81'), pg_temp.room('match'));
select pg_temp.expect(pg_temp.everywhere() = '12345 12345 1234', 'read-only: ' || pg_temp.everywhere()) \g /dev/null
update public.chat_rooms set state = 'closed' where id in (pg_temp.room('-81'), pg_temp.room('general'), pg_temp.room('match'));
select pg_temp.expect(pg_temp.everywhere() = '  ', 'closed: ' || pg_temp.everywhere()) \g /dev/null
select pg_temp.expect(pg_temp.join_as(5, '-81') = 'P0001 not joinable', 'joined a closed room') \g /dev/null
update public.chat_rooms set state = 'open' where id in (pg_temp.room('-81'), pg_temp.room('general'), pg_temp.room('match'));

-- The role counts as it is now, whatever the sign-in token says. An account that is gone hears nothing.
update auth.users set raw_app_meta_data = '{}' where id = pg_temp.u(3);
select pg_temp.expect(pg_temp.listeners('-81') = '124', 'a former moderator still hears a club room') \g /dev/null
update auth.users set raw_app_meta_data = '{"role": "moderator"}' where id = pg_temp.u(3);
-- Nobody can make themselves one: that part of the account is the user's own.
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"role": "admin", "is_admin": true}' where id = pg_temp.u(5);
select pg_temp.expect(pg_temp.listeners('-81') = '1234', 'user_metadata counts as a role') \g /dev/null

-- Other channels: unknown, badly named, or those of notifications and comments, which aren't private ones.
select pg_temp.expect(pg_temp.may(1, topic) = '', 'an admin was let into ' || topic)
from unnest(array['room:' || gen_random_uuid(), 'room:', 'room:' || pg_temp.room('general'), pg_temp.channel('general')::text, 'notifications:x:1', 'comments:7:1']) topic \g /dev/null

-- 5. Who may no longer listen is cut off at once: the room moves to a new channel ----------------------------------
create temp table before as select id, channel from public.chat_rooms;
create function pg_temp.moved() returns text language plpgsql as $$ -- the rooms that moved since the last time
declare
    found text := (select coalesce(string_agg(room.key, ' ' order by room.key), '') from room join before b using (id) join public.chat_rooms r using (id) where r.channel <> b.channel);
begin
    update before b set channel = r.channel from public.chat_rooms r where r.id = b.id;
    return found;
end $$;
insert into public.chat_members (user_id, room_id) values (pg_temp.u(5), pg_temp.room('-81'));
update public.chat_rooms set state = 'read_only' where id = pg_temp.room('-81');
update public.chat_rooms set state = 'open' where id = pg_temp.room('-81');
update public.chat_settings set visible_to = 'everyone' where id;
select pg_temp.expect(pg_temp.moved() = '', 'moved without a reason') \g /dev/null
delete from public.chat_members where user_id = pg_temp.u(5) and room_id = pg_temp.room('-81');
select pg_temp.expect(pg_temp.moved() = '-81', 'leaving a room should move that room only') \g /dev/null
update public.chat_rooms set state = 'closed' where id = pg_temp.room('match');
select pg_temp.expect(pg_temp.moved() = 'match', 'closing a room should move it') \g /dev/null
update public.chat_rooms set state = 'open' where id = pg_temp.room('match');
update public.chat_settings set visible_to = 'admins' where id;
select pg_temp.expect(pg_temp.moved() = '-5 -64 -81 -86 abahani general match', 'who can see Community changed: every room should move') \g /dev/null
update public.chat_settings set visible_to = 'everyone' where id;
select pg_temp.moved() \g /dev/null
set local role service_role;
select public.chat_move_channels() \g /dev/null
reset role;
select pg_temp.expect(pg_temp.moved() = '-5 -64 -81 -86 abahani general match', 'the backend can''t move the rooms') \g /dev/null
select pg_temp.expect((select count(distinct channel) = count(*) from public.chat_rooms), 'two rooms share a channel') \g /dev/null

-- 6. Messages, reactions, reports ------------------------------------------------------------------------------------
set local role service_role;
insert into public.chat_messages (id, room_id, user_id, body) overriding system value
select -10 + n, pg_temp.room('general'), pg_temp.u(4), 'message ' || n from generate_series(1, 3) n; -- -9, -8, -7
insert into public.chat_messages (id, room_id, body, data, dedupe_key) overriding system value values (-6, pg_temp.room('general'), 'Kick-off', '{"rooms": [1]}', 'test:kickoff');
insert into public.chat_reactions (message_id, user_id, emoji) values
    (-8, pg_temp.u(5), 'fire'), (-8, pg_temp.u(6), 'fire'), (-8, pg_temp.u(7), 'ball'), (-7, pg_temp.u(6), 'wow');
reset role;
select pg_temp.expect(pg_temp.error_as('service_role', statement) = error, 'allowed, or another error: ' || statement || ' -> ' || pg_temp.error_as('service_role', statement))
from (values
    ('P0001 own message', format('insert into public.chat_reactions values (-8, %L, ''ball'')', pg_temp.u(4))),
    ('P0001 own message', format('insert into public.chat_reports values (-8, %L)', pg_temp.u(4))),
    ('P0001 own message', format('insert into public.chat_reactions values (-6, %L, ''ball'')', pg_temp.u(5))),
    ('P0001 own message', format('insert into public.chat_reports values (-6, %L)', pg_temp.u(5))),
    ('none', format('insert into public.chat_messages (room_id, user_id, body) values (%s, %L, repeat(''é'', 300))', pg_temp.room('match'), pg_temp.u(4)))
) t (error, statement) \g /dev/null
select pg_temp.expect(pg_temp.error_as('service_role', statement) like code || '%', 'allowed, or another error: ' || statement)
from (values
    ('23514', format('insert into public.chat_messages (room_id, user_id, body) values (%s, %L, repeat(''x'', 301))', pg_temp.room('general'), pg_temp.u(4))),
    ('23514', format('insert into public.chat_messages (room_id, user_id, body) values (%s, %L, E'' \n '')', pg_temp.room('general'), pg_temp.u(4))),
    ('23505', format('insert into public.chat_messages (room_id, body, dedupe_key) values (%s, ''Again'', ''test:kickoff'')', pg_temp.room('general'))),
    ('23514', format('insert into public.chat_reactions values (-8, %L, ''heart'')', pg_temp.u(5))),
    ('23505', format('insert into public.chat_reactions values (-8, %L, ''fire'')', pg_temp.u(5))),
    ('23505', format('insert into public.chat_reactions values (-8, %L, ''clap'')', pg_temp.u(5))),
    ('23503', format('insert into public.chat_reactions values (-99, %L, ''fire'')', pg_temp.u(5)))
) t (code, statement) \g /dev/null

/** The ids on a page, as this person gets them. */
create function pg_temp.ids(page jsonb) returns text language sql as $$ select coalesce(string_agg(m ->> 'id', ' ' order by n), '') from jsonb_array_elements(page -> 'messages') with ordinality t (m, n) $$;
create function pg_temp.page(n int, moderator boolean default false, before bigint default null, size int default 50) returns jsonb language sql as
$$ select public.chat_page(pg_temp.u(n), pg_temp.room('general'), moderator, before, size) $$;
insert into public.chat_reports (message_id, user_id) values (-8, pg_temp.u(5)), (-8, pg_temp.u(6));
select pg_temp.expect((select hidden_at is null from public.chat_messages where id = -8), 'hidden at two reports') \g /dev/null
insert into public.chat_reports (message_id, user_id) values (-8, pg_temp.u(7));
select pg_temp.expect((select hidden_at is not null from public.chat_messages where id = -8), 'not hidden at three reports') \g /dev/null

set local role service_role;
select pg_temp.expect(pg_temp.ids(pg_temp.page(5)) = '-6 -7 -9', 'others: ' || pg_temp.ids(pg_temp.page(5))) \g /dev/null
select pg_temp.expect(pg_temp.ids(pg_temp.page(4)) = '-6 -7 -8 -9', 'the author should still see it') \g /dev/null
select pg_temp.expect(pg_temp.ids(pg_temp.page(3, true)) = '-6 -7 -8 -9', 'moderators should see it') \g /dev/null
select pg_temp.expect(pg_temp.ids(pg_temp.page(5, false, -6, 1)) = '-7' and pg_temp.ids(pg_temp.page(5, false, -9)) = '', 'older messages, page by page') \g /dev/null
select pg_temp.expect(public.chat_page(pg_temp.u(5), -1) = '{"messages": [], "authors": {}}', 'an unknown room') \g /dev/null
select pg_temp.expect(
    (select m -> 'reactions' = '{"ball": 1, "fire": 2}' and m -> 'mine' = '["fire"]' and m -> 'reports' = '3'
     from jsonb_array_elements(pg_temp.page(5, true) -> 'messages') m where m ->> 'id' = '-8'), 'reactions and reports') \g /dev/null
select pg_temp.expect(
    (select bool_and(m -> 'reports' = 'null') and bool_or(m -> 'reactions' = '{}' and m -> 'mine' = '[]') from jsonb_array_elements(pg_temp.page(4) -> 'messages') m),
    'the author was told about the reports, or no reactions isn''t empty') \g /dev/null
insert into public.hidden_profiles (user_id) values (pg_temp.u(4));
select pg_temp.expect(
    pg_temp.page(5) -> 'authors' = jsonb_build_object(pg_temp.u(4), '{"hidden": true, "app_metadata": {}, "user_metadata": {"full_name": "Fan 4"}}'::jsonb),
    'authors: ' || (pg_temp.page(5) ->> 'authors')) \g /dev/null

-- The room list: no match rooms that are over, the members, and the last message everyone can see.
select pg_temp.expect((select members = 1 and last_message_id is null from public.chat_room_list() where club_id = -81), 'members in the list') \g /dev/null
select pg_temp.expect((select last_message_id from public.chat_room_list() where kind = 'general') = -6, 'the last message') \g /dev/null
update public.chat_messages set hidden_at = now() where id = -6;
select pg_temp.expect((select last_message_id from public.chat_room_list() where kind = 'general') = -7, 'a hidden message counts as the last one') \g /dev/null
update public.chat_messages set hidden_at = null where id = -6;
delete from public.chat_reports where message_id = -8 and user_id <> pg_temp.u(7);
select pg_temp.expect((select hidden_at is not null from public.chat_messages where id = -8), 'shown again with a report left') \g /dev/null
delete from public.chat_reports where message_id = -8;
select pg_temp.expect((select hidden_at is null from public.chat_messages where id = -8), 'cleared reports should show it again') \g /dev/null
reset role;

-- 7. Invitations, requests, and whose club is whose -----------------------------------------------------------------
set local role service_role;
insert into public.chat_invites (user_id, club_id) values (pg_temp.u(5), -81);
insert into public.chat_requests (user_id, name, name_key) values (pg_temp.u(5), 'Mohammedan SC', 'mohammedan'), (pg_temp.u(6), 'Mohammedan', 'mohammedan'), (pg_temp.u(5), 'Dhaka XI', 'dhaka xi');
reset role;
select pg_temp.expect(pg_temp.error_as('service_role', statement) like code || '%', 'allowed, or another error: ' || statement)
from (values
    ('23505', format('insert into public.chat_invites (user_id, club_id) values (%L, -81)', pg_temp.u(5))),
    ('23514', 'update public.chat_invites set answer = ''maybe'' where club_id = -81'),
    ('23505', format('insert into public.chat_requests (user_id, name, name_key) values (%L, ''mohammedan sc'', ''mohammedan'')', pg_temp.u(5))),
    ('23514', format('insert into public.chat_requests (user_id, name, name_key) values (%L, repeat(''x'', 61), ''x'')', pg_temp.u(5)))
) t (code, statement) \g /dev/null
update public.chat_requests set decision = 'declined' where name_key = 'mohammedan';
insert into public.chat_requests (user_id, name, name_key) values (pg_temp.u(5), 'Mohammedan SC', 'mohammedan'); -- may ask again after a decision

update auth.users set raw_user_meta_data = v::jsonb from (values
    (4, '{"favorites": {"club": {"id": 81001}}}'), (6, '{"favorites": {"club": {"id": "81001"}}}'), (7, '{"favorites": {"club": {"id": 81001.5}}}'),
    (8, '{"favorites": {"club": {"id": 99999999999999999999999}}}'), (9, '{"favorites": "81001"}'), (3, '{"favorites": {"club": {"id": -1}}}')
) t (n, v) where id = pg_temp.u(n);
set local role service_role;
select pg_temp.expect(
    (select array_agg(club_id || ' ' || right(user_id::text, 1) order by club_id, user_id) from public.chat_club_fans() where user_id::text like 'c0000000-%')
        = array['-81 4', '-64 5', '-5 4', '81001 4'], 'club fans') \g /dev/null
reset role;

-- 8. Clean-up ------------------------------------------------------------------------------------------------------------
create function pg_temp.match_room(k text, kicked_off interval, ended interval default null) returns void language sql as $$
    with made as (
        insert into public.chat_rooms (kind, name, external_match_id, home_team_id, away_team_id, kickoff, ended_at)
        values ('match', k, -100 - (select count(*) from room), -81, -86, now() - kicked_off, now() - ended) returning id
    ) insert into room select k, id from made
$$;
select pg_temp.match_room('ended 25 h ago', '27 hours', '25 hours'), pg_temp.match_room('ended 23 h ago', '27 hours', '23 hours'),
       pg_temp.match_room('slept, over', '27 hours 31 minutes'), pg_temp.match_room('slept, not over', '27 hours 29 minutes'),
       pg_temp.match_room('over, reported', '3 days', '2 days') \g /dev/null
insert into public.chat_messages (id, room_id, user_id, body) overriding system value
select -20 - n, pg_temp.room(k), pg_temp.u(4), 'x' from unnest(array['ended 25 h ago', 'ended 23 h ago', 'over, reported', 'over, reported']) with ordinality t (k, n);
insert into public.chat_reports values (-23, pg_temp.u(5));
insert into public.chat_messages (id, room_id, user_id, body, created_at) overriding system value values
    (-31, pg_temp.room('-81'), pg_temp.u(4), 'too old', now() - interval '30 days'), (-32, pg_temp.room('-81'), pg_temp.u(4), 'just not', now() - interval '29 days 23 hours');
insert into public.chat_reports values (-31, pg_temp.u(5)); -- reported: goes after 30 days all the same

-- Before the clean-up has run, what is over is already gone for everyone.
select pg_temp.expect(pg_temp.listeners(k) = heard, k || ' heard by ' || pg_temp.listeners(k))
from (values ('ended 25 h ago', ''), ('ended 23 h ago', '12345'), ('slept, over', ''), ('slept, not over', '12345')) t (k, heard) \g /dev/null
select pg_temp.expect(
    (select array_agg(name order by name) from public.chat_room_list() where external_match_id <= -100) = array['ended 23 h ago', 'slept, not over'], 'rooms that are over are listed') \g /dev/null
select pg_temp.expect(pg_temp.ids(public.chat_page(pg_temp.u(4), pg_temp.room('-81'))) = '-32', 'a message older than 30 days is shown') \g /dev/null

set local role service_role;
select pg_temp.expect(public.chat_clean_up() = '{"messages": 3, "match_rooms": 2}', 'what the clean-up says') \g /dev/null
select pg_temp.expect((select array_agg(id order by id desc) from public.chat_messages where id between -40 and -20) = array[-22, -23, -32]::bigint[], 'the wrong messages are left') \g /dev/null
select pg_temp.expect(
    (select array_agg(name order by name) from public.chat_rooms where external_match_id <= -100) = array['ended 23 h ago', 'over, reported', 'slept, not over'], 'the wrong rooms are left') \g /dev/null
delete from public.chat_reports where message_id = -23; -- a moderator decided
select pg_temp.expect(public.chat_clean_up() = '{"messages": 1, "match_rooms": 1}', 'a decided room should go too') \g /dev/null
select pg_temp.expect(public.chat_clean_up() = '{"messages": 0, "match_rooms": 0}', 'nothing left to clean up') \g /dev/null

-- 9. The log keeps the room's name and the message -------------------------------------------------------------------------
insert into public.moderation_log (actor_id, action, target_user_id, chat_message_id, room_name, comment_text) values (pg_temp.u(1), 'remove_message', pg_temp.u(4), -8, 'General', 'message 2');
reset role;

-- 10. Running the file again changes nothing --------------------------------------------------------------------------------
update public.chat_rooms set state = 'read_only' where kind = 'general';
create temp table kept as
    select (select jsonb_agg(to_jsonb(r) order by r.id) from public.chat_rooms r) as rooms, (select jsonb_agg(to_jsonb(m) order by m.id) from public.chat_messages m) as messages,
           (select jsonb_agg(to_jsonb(m) order by m.room_id, m.user_id) from public.chat_members m) as members, (select visible_to from public.chat_settings) as visible_to;
\ir ../../supabase_community.sql
select pg_temp.expect(
    rooms = (select jsonb_agg(to_jsonb(r) order by r.id) from public.chat_rooms r) and messages = (select jsonb_agg(to_jsonb(m) order by m.id) from public.chat_messages m)
    and members = (select jsonb_agg(to_jsonb(m) order by m.room_id, m.user_id) from public.chat_members m) and visible_to = (select s.visible_to from public.chat_settings s),
    'a re-run changed something') from kept \g /dev/null

-- 11. Deleting a login as Supabase Auth does: its role has no rights here. Everything of the person goes, and they are cut off. ----
select pg_temp.moved() \g /dev/null
insert into public.chat_reports values (-7, pg_temp.u(5)), (-7, pg_temp.u(6)), (-7, pg_temp.u(7));
create role test_auth_admin nologin;
grant usage on schema auth to test_auth_admin;
grant select, delete on auth.users to test_auth_admin;
set local role test_auth_admin;
delete from auth.users where id in (pg_temp.u(5), pg_temp.u(6), pg_temp.u(7));
reset role;
select pg_temp.expect(pg_temp.moved() = '-64', 'the room of a deleted account should move') \g /dev/null
select pg_temp.expect((select hidden_at is null from public.chat_messages where id = -7), 'the reports went, so the message should show again') \g /dev/null
set local role test_auth_admin;
delete from auth.users where id = pg_temp.u(4);
reset role;
select pg_temp.expect(pg_temp.moved() = '-5 -81 abahani', 'the rooms of a deleted account should move') \g /dev/null
select pg_temp.expect(
    not exists (select 1 from public.chat_members where user_id = pg_temp.u(4)) and not exists (select 1 from public.chat_messages where user_id = pg_temp.u(4))
    and not exists (select 1 from public.chat_reactions where user_id in (pg_temp.u(5), pg_temp.u(6))) and not exists (select 1 from public.chat_invites where user_id = pg_temp.u(5))
    and not exists (select 1 from public.chat_requests where user_id in (pg_temp.u(5), pg_temp.u(6))), 'a deleted account left something') \g /dev/null
select pg_temp.expect((select comment_text is null and room_name = 'General' from public.moderation_log where chat_message_id = -8), 'the text of a deleted account is still in the log') \g /dev/null
select pg_temp.expect(exists (select 1 from public.chat_messages where id = -6), 'the app''s own message went too') \g /dev/null
select pg_temp.expect(pg_temp.may(4, 'room:' || pg_temp.channel('general')) = '', 'a deleted account can still listen') \g /dev/null

rollback;
