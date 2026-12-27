-- FIFA-IQ: "People are talking" and mentions (supabase_community_talking_mentions.sql). Runs in CI (backend/tests/sql/run.sh).
-- Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('d0000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.general() returns bigint language sql as $$ select id from public.chat_rooms where kind = 'general' $$;
create function pg_temp.say(id bigint, room bigint, n int, at timestamptz default now()) returns void language sql as $$
    insert into public.chat_messages (id, room_id, user_id, body, created_at) overriding system value values (id, room, pg_temp.u(n), 'message ' || id, at) $$;
/** The rooms this person is told about, in order: "general, -1". */
create function pg_temp.talking(n int) returns text language sql as $$
    select coalesce(string_agg(case kind when 'general' then kind else id::text end, ', '), 'none') from public.chat_talking(pg_temp.u(n)) $$;
/** Who can be mentioned, by the last digit of their id. */
create function pg_temp.writers(n int, room bigint) returns text language sql as $$
    select coalesce(string_agg(right(user_id::text, 1), ' '), 'none') from public.chat_writers(pg_temp.u(n), room) $$;
/** Who has a notification about this message. */
create function pg_temp.told(message bigint) returns text language sql as $$
    select coalesce(string_agg(right(user_id::text, 1), ' ' order by user_id), 'none') from public.notifications where dedupe_key = 'mention:' || message $$;
create function pg_temp.mention(room bigint, variadic people int[]) returns bigint language sql as $$
    select id from public.chat_post_mentioning(pg_temp.u(1), room, repeat(U&'\FFFC ', cardinality(people)), array(select pg_temp.u(p) from unnest(people) with ordinality x (p, i) order by i), 'One mentioned you', 'Hi') $$;

insert into auth.users (id, email, raw_user_meta_data) select pg_temp.u(n), 'talk' || n || '@example.invalid', jsonb_build_object('full_name', 'Person ' || n, 'email', 'x', 'phone', 'x') from generate_series(1, 7) n;
update auth.users set raw_app_meta_data = '{"role": "admin"}' where id = pg_temp.u(5);
update auth.users set raw_app_meta_data = '{"role": "moderator"}' where id = pg_temp.u(6);
insert into public.chat_rooms (id, kind, club_id) overriding system value values (-1, 'club', 900001), (-2, 'club', 900002);
insert into public.chat_rooms (id, kind, name, external_match_id, home_team_id, away_team_id, kickoff) overriding system value values (-3, 'match', 'A vs B', 900001, 1, 2, now());
delete from public.chat_messages;
update public.chat_settings set visible_to = 'everyone';

-- 1. The switches: on, and the older files leave them alone.
select pg_temp.expect((select talking and typing and mentions from public.chat_settings), 'the switches aren''t on at first') \g /dev/null
update public.chat_settings set typing = false;
\ir ../../supabase_community.sql
\ir ../../supabase_community_one_reaction.sql
\ir ../../supabase_community_emoji_unread.sql
\ir ../../supabase_community_talking_mentions.sql
select pg_temp.expect((select talking and not typing and mentions from public.chat_settings), 'a second run changed a switch') \g /dev/null

-- 2. "People are talking".
insert into public.chat_members (room_id, user_id) values (-1, pg_temp.u(2)), (-2, pg_temp.u(2));
set local role service_role;
select pg_temp.expect(pg_temp.talking(2) = 'none', 'without a message') \g /dev/null
select pg_temp.say(1000001, pg_temp.general(), 1), pg_temp.say(1000002, -1, 1), pg_temp.say(1000003, -3, 1) \g /dev/null
select pg_temp.expect(pg_temp.talking(2) = 'general, -1', 'General first, no match room: ' || pg_temp.talking(4)) \g /dev/null
select pg_temp.expect(pg_temp.talking(2) = 'none', 'told twice') \g /dev/null
select pg_temp.expect(pg_temp.talking(1) = 'none' and pg_temp.talking(3) = 'general', 'their own messages, or a room they aren''t in') \g /dev/null
select pg_temp.say(1000010, -1, 1), pg_temp.say(1000011, -2, 1), pg_temp.say(1000012, pg_temp.general(), 2) \g /dev/null
select pg_temp.expect(pg_temp.talking(2) = '-2, -1', 'the latest first, their own don''t count') \g /dev/null
select pg_temp.say(1000020, -1, 1), pg_temp.say(1000021, -2, 1), pg_temp.say(1000022, pg_temp.general(), 1), pg_temp.say(1000023, pg_temp.general(), 1, now() - interval '31 days') \g /dev/null
select public.chat_mark_read(pg_temp.u(2), -1, 1000020) \g /dev/null
update public.chat_messages set hidden_at = now() where id = 1000022;
select pg_temp.expect(pg_temp.talking(2) = '-2', 'one that was read, a hidden one, an old one') \g /dev/null
select public.chat_mark_read(pg_temp.u(2), pg_temp.general(), 1000023) \g /dev/null
select pg_temp.say(1000024, pg_temp.general(), 1, now() - interval '25 hours') \g /dev/null
select pg_temp.expect(pg_temp.talking(2) = 'none', 'a message from 25 hours ago') \g /dev/null
select pg_temp.say(1000025, pg_temp.general(), 1, now() - interval '23 hours') \g /dev/null
select pg_temp.expect(pg_temp.talking(2) = 'general', 'a message from 23 hours ago') \g /dev/null
select pg_temp.expect((select unread from public.chat_unread(pg_temp.u(2)) where kind = 'general') = 2, 'the unread number counts both') \g /dev/null
select pg_temp.say(1000030, -1, 1), pg_temp.say(1000031, -2, 1) \g /dev/null
update public.chat_rooms set state = 'closed' where id = -2;
update public.chat_settings set talking = false;
select pg_temp.expect(pg_temp.talking(2) = 'none', 'switched off for all') \g /dev/null
update public.chat_settings set talking = true;
insert into public.notification_prefs (user_id, prefs) values (pg_temp.u(2), '{"community_talking": false}');
select pg_temp.expect(pg_temp.talking(2) = 'none', 'switched off by them') \g /dev/null
update public.notification_prefs set prefs = '{"community_talking": true}' where user_id = pg_temp.u(2);
select pg_temp.expect(pg_temp.talking(2) = '-1', 'on again: what came meanwhile, but not in a closed room') \g /dev/null
update public.chat_rooms set state = 'open' where id = -2;

-- 3. Who can be mentioned.
delete from public.chat_messages;
select pg_temp.say(1000100 + n, -1, n) from generate_series(1, 5) n \g /dev/null
select pg_temp.say(1000110, -1, 2), pg_temp.say(1000111, -2, 6), pg_temp.say(1000112, -1, 7, now() - interval '31 days') \g /dev/null
reset role;
insert into public.hidden_profiles (user_id) values (pg_temp.u(3));
update public.chat_messages set hidden_at = now() where id = 1000104;
set local role service_role;
select pg_temp.expect(pg_temp.writers(1, -1) = '2 5', 'not myself, another room, a hidden profile or message, or too old: ' || pg_temp.writers(1, -1)) \g /dev/null
select pg_temp.expect((select user_metadata from public.chat_writers(pg_temp.u(1), -1) limit 1) = '{"full_name": "Person 2"}', 'more than the name') \g /dev/null

-- 4. Mentioning: who is told.
create temp table mine as select pg_temp.mention(-1, 2, 4, 2) as id;
select pg_temp.expect((select string_agg(n || ':' || right(user_id::text, 1), ' ' order by n) from public.chat_mentions where message_id = (select id from mine)) = '1:2 2:4 3:2', 'who is saved') \g /dev/null
select pg_temp.expect(pg_temp.told((select id from mine)) = '2', 'once, and not who isn''t in the club''s room: ' || pg_temp.told((select id from mine))) \g /dev/null
select pg_temp.expect((select (kind, title, body, link)::text from public.notifications where dedupe_key = 'mention:' || (select id from mine)) = '(community_mention,"One mentioned you",Hi,/community/-1)', 'the notification') \g /dev/null
select pg_temp.expect(pg_temp.told(pg_temp.mention(pg_temp.general(), 1, 4)) = '4', 'General: everyone, not myself') \g /dev/null
select pg_temp.expect((select (hidden, user_metadata)::text from public.chat_mentioned(array[(select id from mine)]) where n = 2) = '(f,"{""full_name"": ""Person 4""}")', 'who they are now') \g /dev/null
insert into public.notification_prefs (user_id, prefs) values (pg_temp.u(4), '{"community_mention": false}');
select pg_temp.expect(pg_temp.told(pg_temp.mention(pg_temp.general(), 2, 4)) = '2', 'who switched it off') \g /dev/null
update public.chat_settings set visible_to = 'moderators';
select pg_temp.expect(pg_temp.told(pg_temp.mention(pg_temp.general(), 2, 5, 6)) = '5 6', 'open to moderators') \g /dev/null
update public.chat_settings set visible_to = 'admins';
select pg_temp.expect(pg_temp.told(pg_temp.mention(pg_temp.general(), 2, 5, 6)) = '5', 'open to admins') \g /dev/null
update public.chat_settings set visible_to = 'everyone';
do $$
begin
    begin
        perform pg_temp.mention(-1, 2, 4, 5, 6);
        raise exception 'TEST FAILED: four people' using errcode = 'TF001';
    exception when check_violation then null;
    end;
end $$;
select pg_temp.expect(not exists (select 1 from public.chat_messages m where body = repeat(U&'\FFFC ', 4)), 'saved in part') \g /dev/null

-- 5. The notification goes with the message, and when reports hide it.
insert into public.chat_reports (message_id, user_id) select (select id from mine), pg_temp.u(n) from generate_series(3, 4) n;
select pg_temp.expect(pg_temp.told((select id from mine)) = '2', 'two reports') \g /dev/null
insert into public.chat_reports (message_id, user_id) values ((select id from mine), pg_temp.u(5));
select pg_temp.expect(pg_temp.told((select id from mine)) = 'none', 'hidden') \g /dev/null
truncate mine;
insert into mine select pg_temp.mention(-1, 2);
insert into public.notifications (user_id, kind, title, dedupe_key) values (pg_temp.u(2), 'system', 'Another', 'another');
delete from public.chat_messages where id = (select id from mine);
select pg_temp.expect(pg_temp.told((select id from mine)) = 'none' and exists (select 1 from public.notifications where dedupe_key = 'another'), 'deleted') \g /dev/null
truncate mine;
insert into mine select pg_temp.mention(-1, 2);
update public.chat_messages set created_at = now() - interval '31 days' where id = (select id from mine);
select public.chat_clean_up() \g /dev/null
select pg_temp.expect(pg_temp.told((select id from mine)) = 'none', 'cleaned up') \g /dev/null

-- 6. A deleted account: of who is mentioned, and of the writer.
truncate mine;
insert into mine select pg_temp.mention(-1, 2, 5);
reset role;
delete from auth.users where id = pg_temp.u(2);
select pg_temp.expect((select string_agg(n || ':' || right(user_id::text, 1), ' ') from public.chat_mentions where message_id = (select id from mine)) = '2:5', 'the other one keeps the place') \g /dev/null
select pg_temp.expect(not exists (select 1 from public.chat_alerts where user_id = pg_temp.u(2)), 'a deleted account is kept') \g /dev/null
insert into mine select pg_temp.mention(pg_temp.general(), 5);
delete from auth.users where id = pg_temp.u(1);
select pg_temp.expect(not exists (select 1 from public.notifications where kind = 'community_mention' and user_id = pg_temp.u(5)), 'the writer''s account') \g /dev/null

-- 7. Only the backend.
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array[
            'select * from public.chat_alerts', 'select * from public.chat_mentions', 'select * from public.chat_talking(null)',
            'select * from public.chat_writers(null, 1)', 'select * from public.chat_mentioned(array[1])',
            'select * from public.chat_post_mentioning(null, 1, ''x'', null, ''x'', ''x'')'] loop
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
