-- FIFA-IQ: Community's match rooms (supabase_community_match_rooms.sql). Runs in CI (backend/tests/sql/run.sh).
-- Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('e0000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.general() returns bigint language sql as $$ select id from public.chat_rooms where kind = 'general' $$;
create function pg_temp.make(key text, match_id bigint, home bigint, away bigint, starts timestamptz) returns bigint language sql as $$
    select room_id from public.chat_match_create('A vs B', key, match_id, home, away, starts, '{"home": {"name": "A"}, "away": {"name": "B"}}', 'There is a chat room for A vs B') $$;
/** Who has the notification, by the last digit of their id, with the answer. */
create function pg_temp.told(room bigint) returns text language sql as $$
    select coalesce(string_agg(right(user_id::text, 1) || coalesce(':' || (data ->> 'answer'), '') || case when read_at is null then '' else '*' end, ' ' order by user_id), 'none')
    from public.notifications where dedupe_key = 'match_invite:' || room $$;
create function pg_temp.asked(n int) returns bigint language sql as $$ select room_id from public.chat_match_question(pg_temp.u(n)) $$;
create function pg_temp.numbers(room bigint) returns text language sql as $$ select invited || ' ' || joined || ' ' || not_now from public.chat_match_numbers() where room_id = room $$;
create function pg_temp.refused(what text, wanted text) returns void language plpgsql as $$
begin
    begin
        execute what;
    exception when others then
        perform pg_temp.expect(sqlerrm like '%' || wanted || '%', what || ': ' || sqlerrm);
        return;
    end;
    raise exception 'TEST FAILED: not refused: %', what using errcode = 'TF001';
end $$;

-- 1 to 3 like club 81, 4 likes 86, 5 another club, 6 nothing, 7 the text "81" and not the number, 8 switched it off, 9 is a moderator with 86.
insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(n), 'match' || n || '@example.invalid', case when club is null then '{}' else jsonb_build_object('favorites', jsonb_build_object('club', jsonb_build_object('id', club))) end
from (values (1, '81'::jsonb), (2, '81'), (3, '81'), (4, '86'), (5, '5'), (6, null), (7, '"81"'), (8, '81'), (9, '86')) x (n, club);
update auth.users set raw_app_meta_data = '{"role": "moderator"}' where id = pg_temp.u(9);
insert into public.notification_prefs (user_id, prefs) values (pg_temp.u(8), '{"community_match_invite": false}');
delete from public.chat_messages;
delete from public.chat_rooms where kind = 'match';
update public.chat_settings set visible_to = 'everyone';
create temp table t (name text primary key, id bigint);
grant all on t to service_role;

-- 1. Making one: the room, the invitations and the message in General.
set local role service_role;
insert into t values ('one', pg_temp.make('fd:900100', 900100, 81, 86, now() + interval '2 days'));
select pg_temp.expect((select (kind, state, external_match_id, home_team_id, away_team_id, ended_at)::text from public.chat_rooms where id = (select id from t)) = '(match,open,900100,81,86,)', 'the room') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t)) = '1 2 3 4 9', 'who is invited: ' || pg_temp.told((select id from t))) \g /dev/null
select pg_temp.expect((select (title, body, link, data ->> 'room_id', data #>> '{home,name}', (data ->> 'kickoff')::timestamptz = now() + interval '2 days')::text from public.notifications where dedupe_key = 'match_invite:' || (select id from t) and user_id = pg_temp.u(1))
    = format('("A vs B","Join the chat?",/community/%1$s,%1$s,A,t)', (select id from t)), 'the notification') \g /dev/null
select pg_temp.expect((select (room_id = pg_temp.general(), user_id, body, data ->> 'room_id')::text from public.chat_messages) = format('(t,,"There is a chat room for A vs B",%s)', (select id from t)), 'the message in General') \g /dev/null
select pg_temp.refused('select pg_temp.make(''fd:900100'', 900100, 81, 86, now())', 'room exists') \g /dev/null
select pg_temp.refused('select pg_temp.make(''own:81-86:2031-01-01'', null, 86, 81, now())', 'room exists') \g /dev/null
select pg_temp.expect((select count(*) from public.chat_messages) = 1, 'a refused one said something') \g /dev/null
-- Without a match id, twice.
insert into t values ('own', pg_temp.make('own:900001-900002:2031-01-01', null, 900001, 900002, now() + interval '1 day')), ('own2', pg_temp.make('own:900001-900003:2031-01-01', null, 900001, 900003, now()));
select pg_temp.expect(pg_temp.told((select id from t where name = 'own')) = 'none', 'nobody''s club') \g /dev/null
reset role;
select pg_temp.refused('insert into public.chat_rooms (kind, name, home_team_id, away_team_id) values (''match'', ''A vs B'', 1, 2)', 'chat_rooms_kind_columns') \g /dev/null
select pg_temp.refused('insert into public.chat_rooms (kind, name, external_match_id) values (''club'', ''A club'', 3)', 'chat_rooms_kind_columns') \g /dev/null
select pg_temp.refused('update public.chat_rooms set end_reason = ''finished'' where kind = ''match''', 'chat_rooms_end_reason') \g /dev/null
-- The old files again, with these rooms: nothing is lost, and nobody is asked twice.
\ir ../../supabase_community.sql
\ir ../../supabase_community_one_reaction.sql
\ir ../../supabase_community_emoji_unread.sql
\ir ../../supabase_community_talking_mentions.sql
\ir ../../supabase_community_match_rooms.sql
select pg_temp.expect((select count(*) from public.chat_rooms where kind = 'match') = 3 and pg_temp.told((select id from t where name = 'one')) = '1 2 3 4 9', 'a second run') \g /dev/null

-- 2. The question on the page.
set local role service_role;
select pg_temp.expect(pg_temp.asked(1) = (select id from t where name = 'one'), 'who is invited') \g /dev/null
select pg_temp.expect(pg_temp.asked(5) is null and pg_temp.asked(6) is null and pg_temp.asked(7) is null and pg_temp.asked(8) is null, 'who isn''t') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'one')) = '1 2 3 4 9', 'the question changed something') \g /dev/null
reset role;
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": 81}}}' where id = pg_temp.u(6);
set local role service_role;
select pg_temp.expect(pg_temp.asked(6) = (select id from t where name = 'one'), 'a new fan') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'one')) = '1 2 3 4 6* 9', 'the new fan has it in the bell, read') \g /dev/null
-- Two matches: the one that starts first.
insert into t values ('soon', pg_temp.make('fd:900101', 900101, 5, 81, now() - interval '1 hour'));
select pg_temp.expect(pg_temp.asked(1) = (select id from t where name = 'soon') and pg_temp.asked(4) = (select id from t where name = 'one'), 'the first of two') \g /dev/null

-- 3. The answer.
select public.chat_match_answer(pg_temp.u(1), (select id from t where name = 'soon'), 'not_now'), public.chat_match_answer(pg_temp.u(1), (select id from t where name = 'one'), 'join') \g /dev/null
select pg_temp.expect(pg_temp.asked(1) is null, 'asked again') \g /dev/null
select public.chat_match_answer(pg_temp.u(1), (select id from t where name = 'one'), 'not_now'), public.chat_match_answer(pg_temp.u(5), (select id from t where name = 'one'), 'join') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'one')) like '1:join* 2 3 4%', '"not now" undid a "join"') \g /dev/null
-- Opening the room answers it, and only once; who opened it first isn't asked at all.
select public.chat_mark_read(pg_temp.u(2), (select id from t where name = 'one'), 0), public.chat_mark_read(pg_temp.u(2), (select id from t where name = 'one'), 0) \g /dev/null
select public.chat_mark_read(pg_temp.u(1), (select id from t where name = 'soon'), 0) \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'one')) like '1:join* 2:join* 3 4%', 'opened from the list') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'soon')) like '1:join* 2 3 5%', 'opened after "not now": ' || pg_temp.told((select id from t where name = 'soon'))) \g /dev/null
select pg_temp.expect(pg_temp.numbers((select id from t where name = 'one')) = '6 2 0', 'the numbers: ' || pg_temp.numbers((select id from t where name = 'one'))) \g /dev/null
reset role;
insert into public.chat_reads (user_id, room_id, last_read_id) values (pg_temp.u(5), (select id from t where name = 'one'), 0);
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": 86}}}' where id = pg_temp.u(5);
set local role service_role;
select pg_temp.expect(pg_temp.asked(5) is null, 'asked although they had opened it before they were invited') \g /dev/null
reset role;
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": 5}}}' where id = pg_temp.u(5);
set local role service_role;
-- Who may ask: open to moderators only, and a room that is closed or read-only.
update public.chat_settings set visible_to = 'moderators';
select pg_temp.expect(pg_temp.asked(4) is null and pg_temp.asked(9) is not null, 'open to moderators') \g /dev/null
update public.chat_settings set visible_to = 'admins';
select pg_temp.expect(pg_temp.asked(9) is null, 'open to admins') \g /dev/null
update public.chat_settings set visible_to = 'everyone';
update public.chat_rooms set state = 'read_only' where id = (select id from t where name = 'one');
select pg_temp.expect(pg_temp.asked(4) is null, 'a read-only room') \g /dev/null
update public.chat_rooms set state = 'open' where id = (select id from t where name = 'one');

-- 4. Unread and "People are talking": not for the app's messages, and in a match room only once it was opened.
select public.chat_mark_read(pg_temp.u(n), pg_temp.general(), 0) from generate_series(1, 4) n \g /dev/null
select pg_temp.expect((select unread from public.chat_unread(pg_temp.u(1)) where kind = 'general') = 0, 'the app''s message is unread') \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_talking(pg_temp.u(3))), 'the app is talking') \g /dev/null
insert into public.chat_messages (room_id, user_id, body) values ((select id from t where name = 'one'), pg_temp.u(2), 'Hi');
select pg_temp.expect((select unread from public.chat_unread(pg_temp.u(1)) where room_id = (select id from t where name = 'one')) is null, 'unread, but never opened') \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_talking(pg_temp.u(3))), 'talking, but never opened') \g /dev/null
insert into public.chat_reads (user_id, room_id, last_read_id) values (pg_temp.u(1), (select id from t where name = 'one'), 0);
select pg_temp.expect((select unread from public.chat_unread(pg_temp.u(1)) where room_id = (select id from t where name = 'one')) = 1, 'unread') \g /dev/null
select pg_temp.expect((select (id, kind, name)::text from public.chat_talking(pg_temp.u(1))) = format('(%s,match,"A vs B")', (select id from t where name = 'one')), 'talking') \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_talking(pg_temp.u(2))), 'their own message') \g /dev/null
select pg_temp.expect((select string_agg(right(user_id::text, 1), ' ') from public.chat_writers(pg_temp.u(1), (select id from t where name = 'one'))) = '2'
    and not exists (select 1 from public.chat_writers(pg_temp.u(1), pg_temp.general())), 'who can be mentioned') \g /dev/null
select pg_temp.expect(public.chat_page(pg_temp.u(1), pg_temp.general()) -> 'messages' -> 0 ->> 'user_id' is null, 'the page with the app''s message') \g /dev/null
do $$
declare
    said bigint := (select id from public.chat_messages where user_id is null limit 1);
begin
    perform pg_temp.refused(format('insert into public.chat_reactions (message_id, user_id, emoji) values (%s, %L, ''fire'')', said, pg_temp.u(1)), 'own message');
    perform pg_temp.refused(format('insert into public.chat_reports (message_id, user_id) values (%s, %L)', said, pg_temp.u(1)), 'own message');
end $$;

-- 5. A new kick-off time, the end, and the clean-up.
update public.chat_rooms set kickoff = now() + interval '5 days' where id = (select id from t where name = 'one');
select pg_temp.expect((select bool_and((data ->> 'kickoff')::timestamptz = now() + interval '5 days') from public.notifications where dedupe_key = 'match_invite:' || (select id from t where name = 'one')), 'the new kick-off time') \g /dev/null
update public.chat_rooms set ended_at = now(), end_reason = 'postponed' where id = (select id from t where name = 'one');
select pg_temp.expect(pg_temp.told((select id from t where name = 'one')) = '1:join* 2:join*', 'ended: ' || pg_temp.told((select id from t where name = 'one'))) \g /dev/null
select pg_temp.expect(pg_temp.asked(4) is null, 'asked after the end') \g /dev/null
select pg_temp.refused('select pg_temp.make(''fd:900100'', 900100, 81, 86, now() + interval ''1 day'')', 'room exists') \g /dev/null
-- A match that goes on after all: who hasn't answered is asked again, who has isn't.
update public.chat_rooms set ended_at = null, end_reason = null where id = (select id from t where name = 'one');
select pg_temp.expect(pg_temp.asked(4) = (select id from t where name = 'one') and pg_temp.asked(1) is null, 'open again') \g /dev/null
-- The time an admin set has passed: nobody is asked, even before the backend has ended it.
update public.chat_rooms set kickoff = now() - interval '3 hours 31 minutes' where id = (select id from t where name = 'one');
select pg_temp.expect(pg_temp.asked(4) is null, '3 and a half hours after the kick-off') \g /dev/null
update public.chat_rooms set ended_at = now() - interval '23 hours', end_reason = 'finished' where id = (select id from t where name = 'one');
select public.chat_clean_up() \g /dev/null
select pg_temp.expect(exists (select 1 from public.chat_rooms where id = (select id from t where name = 'one')), 'deleted after 23 hours') \g /dev/null
-- Over, but kept for a reported message: it isn't unread, and it doesn't stand in the way of a new room.
insert into public.chat_reports (message_id, user_id) select id, pg_temp.u(3) from public.chat_messages where room_id = (select id from t where name = 'one');
update public.chat_rooms set ended_at = now() - interval '25 hours' where id = (select id from t where name = 'one');
select public.chat_clean_up() \g /dev/null
select pg_temp.expect(exists (select 1 from public.chat_rooms where id = (select id from t where name = 'one')), 'a reported message is gone') \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_unread(pg_temp.u(1)) where room_id = (select id from t where name = 'one')), 'unread in a room that is over') \g /dev/null
insert into t values ('again', pg_temp.make('fd:900100', 900100, 81, 86, now() + interval '1 day'));
select pg_temp.expect(pg_temp.told((select id from t where name = 'again')) = '3 4 6 9', 'who answered is asked again: ' || pg_temp.told((select id from t where name = 'again'))) \g /dev/null
delete from public.chat_reports;
select public.chat_clean_up() \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_rooms where id = (select id from t where name = 'one')) and pg_temp.told((select id from t where name = 'one')) = 'none', 'kept after 24 hours') \g /dev/null

-- 6. Deleting one, for a mistake.
select pg_temp.expect((select (room_id = pg_temp.general() and message_id is not null) from public.chat_match_delete((select id from t where name = 'again'))), 'which message is gone') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from t where name = 'again')) = 'none' and not exists (select 1 from public.chat_messages where dedupe_key = 'match_room:' || (select id from t where name = 'again')), 'something is left') \g /dev/null
select public.chat_match_delete(pg_temp.general()) \g /dev/null
select pg_temp.expect(pg_temp.general() is not null, 'General was deleted') \g /dev/null
insert into t values ('last', pg_temp.make('fd:900100', 900100, 81, 86, now() + interval '1 day'));
select pg_temp.expect(pg_temp.told((select id from t where name = 'last')) = '3 4 6 9', 'made again after deleting') \g /dev/null
update public.chat_match_invites set created_at = now() - interval '91 days', match_key = case when user_id = pg_temp.u(1) then 'fd:1' else match_key end where match_key = 'fd:900100';
insert into t values ('other', pg_temp.make('fd:900102', 900102, 900001, 900004, now()));
select pg_temp.expect((select count(*) from public.chat_match_invites where match_key = 'fd:1') = 0 and (select count(*) from public.chat_match_invites where match_key = 'fd:900100') = 5, 'old answers') \g /dev/null

-- 7. Only the backend.
reset role;
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array[
            'select * from public.chat_match_invites', 'select * from public.chat_match_question(null)', 'select public.chat_match_answer(null, 1, ''join'')',
            'select * from public.chat_match_create(''x'', ''x'', 1, 1, 2, now(), ''{}'', ''x'')', 'select * from public.chat_match_delete(1)',
            'select * from public.chat_match_numbers()', 'select * from public.chat_unread(null)', 'select * from public.chat_talking(null)'] loop
            begin
                execute what;
                raise exception 'TEST FAILED: % can: %', who, what using errcode = 'TF001';
            exception when insufficient_privilege then null;
            end;
        end loop;
        reset role;
    end loop;
end;
$$;

rollback;
