-- FIFA-IQ: notifications on phones and computers (supabase_push.sql). Runs in CI (backend/tests/sql/run.sh).
-- Rolled back; fails loudly with "TEST FAILED". In one transaction now() stands still, so times are set by hand.

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('fa000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.n(u uuid) returns text language sql immutable as $$ select right(u::text, 2)::int::text $$;
create function pg_temp.add(n int, address text, kind text default 'Chrome on Android') returns bigint language sql as $$
    select public.push_device_add(pg_temp.u(n), 'https://push.test/' || address, 'key', 'secret', kind) $$;
create function pg_temp.devices(n int) returns text language sql as $$
    select coalesce(string_agg(replace(endpoint, 'https://push.test/', ''), ' ' order by coalesce(last_ok_at, created_at), id), 'none') from public.push_devices where user_id = pg_temp.u(n) $$;
create function pg_temp.tell(n int, kind text, key text, ago interval default '0', readat timestamptz default null) returns bigint language sql as $$
    insert into public.notifications (user_id, kind, title, body, link, image, data, dedupe_key, created_at, read_at)
    values (pg_temp.u(n), kind, 'T ' || key, 'B', '/x', 'i.png', '{"a": 1}', key, now() - ago, readat) returning id $$;
/** What is taken: who and what, in the order it is sent. */
create function pg_temp.claim(most int default 100) returns text language sql as $$
    select coalesce(string_agg(pg_temp.n(c.user_id) || ':' || coalesce(c.title, c.kind || ' ' || (c.data ->> 'name')), ', ' order by c.n), 'nothing') from (select *, row_number() over () as n from public.push_claim(most)) c $$;
create function pg_temp.waiting() returns bigint language sql as $$ select count(*) from public.push_queue $$;
create function pg_temp.id_of(address text) returns bigint language sql as $$ select id from public.push_devices where endpoint = 'https://push.test/' || address $$;
create function pg_temp.setting(value jsonb) returns void language sql as $$
    insert into public.notifier_state (key, value) values ('push', value) on conflict (key) do update set value = excluded.value $$;

delete from public.push_queue; delete from public.push_devices; delete from public.push_counts; delete from public.push_talks;
delete from public.notifier_state where key in ('push', 'push_problem');
insert into auth.users (id, email) select pg_temp.u(n), 'push' || n || '@example.invalid' from generate_series(1, 60) n;
set local role service_role;

-- 1. Devices: one account at a time, 10 at most, and the one unused for longest goes.
select pg_temp.expect(pg_temp.add(1, 'a') = pg_temp.id_of('a'), 'a device') \g /dev/null
select pg_temp.expect(pg_temp.add(1, 'a', 'Edge on Windows') = pg_temp.id_of('a'), 'the same device again') \g /dev/null
select pg_temp.expect((select count(*) = 1 from public.push_devices), 'is still one') \g /dev/null
select pg_temp.expect((select device = 'Edge on Windows' from public.push_devices), 'under its new name') \g /dev/null
create temp table before as select id, created_at from public.push_devices;
update public.push_devices set last_ok_at = now();
select pg_temp.expect(pg_temp.add(2, 'a') <> (select id from before) and pg_temp.devices(1) = 'none' and pg_temp.devices(2) = 'a', 'someone else signs in on it') \g /dev/null
select pg_temp.expect((select last_ok_at is null from public.push_devices where user_id = pg_temp.u(2)), 'and it starts as new') \g /dev/null
select pg_temp.add(3, 'd' || i) from generate_series(1, 10) i \g /dev/null
update public.push_devices set created_at = now() - make_interval(days => 20 - right(endpoint, 1)::int) where user_id = pg_temp.u(3) and endpoint not like '%d10';
update public.push_devices set last_ok_at = now() - interval '1 hour' where endpoint like '%/d1'; -- the oldest, but it still works
select pg_temp.expect(pg_temp.add(3, 'd5') is not null and (select count(*) = 10 from public.push_devices where user_id = pg_temp.u(3)), 'one of the 10 again') \g /dev/null
select pg_temp.add(3, 'd11') \g /dev/null
select pg_temp.expect(pg_temp.devices(3) = 'd3 d4 d5 d6 d7 d8 d9 d1 d10 d11', 'the 11th: ' || pg_temp.devices(3)) \g /dev/null
do $$ begin
    insert into public.push_devices (user_id, endpoint, p256dh, auth, device) values (pg_temp.u(1), 'http://push.test/x', 'k', 'a', 'd');
    raise exception 'TEST FAILED: an address without https' using errcode = 'TF001';
exception when check_violation then null; end $$;

-- 2. The queue: every new line of who has a device, whatever its kind, and nothing else.
select pg_temp.add(4, 'x'), pg_temp.add(4, 'y') \g /dev/null
select pg_temp.tell(4, k, 'k:' || k) from unnest('{match_reminder,result,schedule_change,standings,player,prediction,comment_like,comment_reply,community_mention,community_invite,community_match_invite,announcement,account}'::text[]) k \g /dev/null
select pg_temp.tell(5, 'result', 'no device'), pg_temp.tell(4, 'community_hello', 'read', '0', now()) \g /dev/null
insert into public.notifications (user_id, kind, title, dedupe_key, dismissed_at) values (pg_temp.u(4), 'result', 'T', 'removed', now());
select pg_temp.expect((select count(*) = 13 and bool_and(user_id = pg_temp.u(4)) from public.push_queue), 'what waits') \g /dev/null
-- The same key again, as a second server would, adds nothing. A line that changes isn't new.
insert into public.notifications (user_id, kind, title, dedupe_key) values (pg_temp.u(4), 'result', 'T', 'k:result') on conflict (user_id, dedupe_key) do nothing;
update public.notifications set title = 'Rahim and 1 other liked your comment', data = '{"likers": 2}' where dedupe_key = 'k:comment_like';
select pg_temp.expect((select count(*) = 13 from public.push_queue), 'still the same') \g /dev/null
select pg_temp.expect((select string_agg(title, '') from public.push_claim(100) where kind = 'comment_like') = 'Rahim and 1 other liked your comment', 'as it is now, not as it was') \g /dev/null
select pg_temp.expect(pg_temp.claim() = 'nothing', 'nobody gets it twice') \g /dev/null
-- What comes out.
select pg_temp.tell(4, 'result', 'one') \g /dev/null
select pg_temp.expect((select count(*) = 1 and bool_and(c.user_id = pg_temp.u(4) and c.kind = 'result' and c.title = 'T one' and c.body = 'B' and c.link = '/x' and c.image = 'i.png' and c.data = '{"a": 1}'
    and not c.urgent and c.notification_id = n.id and c.created_at = now() and c.devices = (select jsonb_agg(jsonb_build_object('id', id, 'endpoint', endpoint, 'p256dh', 'key', 'auth', 'secret') order by id)
    from public.push_devices where user_id = pg_temp.u(4))) from public.push_claim(5) c join public.notifications n on n.dedupe_key = 'one'), 'what comes out') \g /dev/null
-- Goals, countdowns and kick-offs first, the rest in order, and only as many as asked for.
select pg_temp.tell(4, 'result', 'r1'), pg_temp.tell(4, 'match_reminder', 'upcoming:1'), pg_temp.tell(4, 'match_reminder', 'live:1'), pg_temp.tell(4, 'countdown', 'soon15:1'), pg_temp.tell(4, 'goal', 'goal:1') \g /dev/null
select pg_temp.expect(pg_temp.claim(0) = 'nothing' and pg_temp.claim(2) = '4:T live:1, 4:T soon15:1', 'the first two') \g /dev/null
select pg_temp.expect(pg_temp.claim() = '4:T goal:1, 4:T r1, 4:T upcoming:1', 'the rest') \g /dev/null
-- Too old: 10 minutes for goals, countdowns and kick-offs, 2 hours for the rest.
select pg_temp.tell(4, k, y || a, a::interval) from (values ('goal', 'goal:2:'), ('countdown', 'soon60:2:'), ('match_reminder', 'live:2:')) x (k, y), unnest('{9 minutes,11 minutes}'::text[]) a \g /dev/null
select pg_temp.tell(4, k, y || a, a::interval) from (values ('result', 'result:2:'), ('match_reminder', 'upcoming:2:'), ('announcement', 'a:2:')) x (k, y), unnest('{119 minutes,121 minutes}'::text[]) a \g /dev/null
select pg_temp.expect((select string_agg(title, ', ' order by title) from public.push_claim(100)) = 'T a:2:119 minutes, T goal:2:9 minutes, T live:2:9 minutes, T result:2:119 minutes, T soon60:2:9 minutes, T upcoming:2:119 minutes', 'too old') \g /dev/null
select pg_temp.expect(pg_temp.waiting() = 0, 'and gone') \g /dev/null
-- Read, removed or deleted before it was sent; the last device gone; the account gone.
select pg_temp.tell(4, 'result', 'w' || i) from generate_series(1, 4) i \g /dev/null
update public.notifications set read_at = now() where dedupe_key = 'w1'; update public.notifications set dismissed_at = now() where dedupe_key = 'w2'; delete from public.notifications where dedupe_key = 'w3';
select pg_temp.expect(pg_temp.claim() = '4:T w4', 'read, removed and deleted ones') \g /dev/null
select pg_temp.add(6, 'z'), pg_temp.add(7, 'zz'), pg_temp.tell(6, 'result', 'v'), pg_temp.tell(7, 'result', 'v') \g /dev/null
delete from public.push_devices where user_id = pg_temp.u(6);
reset role; delete from auth.users where id = pg_temp.u(7); set local role service_role;
select pg_temp.expect(pg_temp.claim() = 'nothing' and pg_temp.waiting() = 0 and pg_temp.devices(7) = 'none', 'no device, no account') \g /dev/null
-- The switch: nothing waits, and what already waited isn't sent later. Other settings don't turn it off.
select pg_temp.tell(4, 'result', 's1'), pg_temp.setting('{"on": false}') \g /dev/null
select pg_temp.tell(4, 'result', 's2') \g /dev/null
select pg_temp.expect(pg_temp.waiting() = 1 and pg_temp.claim() = 'nothing' and pg_temp.waiting() = 0, 'switched off') \g /dev/null
select pg_temp.setting('{"people": 20}'), pg_temp.tell(4, 'result', 's3') \g /dev/null
select pg_temp.expect(pg_temp.claim() = '4:T s3', 'on again') \g /dev/null

-- 3. How it went.
select public.push_report(array[(select min(id) from public.push_devices where user_id = pg_temp.u(4)), (select min(id) from public.push_devices where user_id = pg_temp.u(4))], array[(select max(id) from public.push_devices where user_id = pg_temp.u(4))], 3, 'Google''s push service didn''t answer.') \g /dev/null
select public.push_report('{}', '{}', 0) \g /dev/null
select public.push_report('{}', '{}', 1) \g /dev/null
select pg_temp.expect(pg_temp.devices(4) = 'x' and (select last_ok_at = now() from public.push_devices where user_id = pg_temp.u(4)), 'a device that is gone, and one that works') \g /dev/null
insert into public.push_counts values (date_trunc('hour', now()) - interval '25 hours', 100, 100), (date_trunc('hour', now()) - interval '3 days', 1, 1);
select pg_temp.expect((select (people, devices, sent, failed, problem, problem_at) = (3::bigint, 12::bigint, 2::bigint, 4::bigint, 'Google''s push service didn''t answer.', now()) from public.push_numbers()), 'the numbers') \g /dev/null
select public.push_report('{1}', '{}', 0) \g /dev/null
select pg_temp.expect((select count(*) = 2 from public.push_counts), 'old numbers go') \g /dev/null

-- 4. "People are talking". Rooms: General, club 91001 and a match room; 21 to 35 write, 40 and up listen.
reset role;
delete from public.push_talks; delete from public.notifier_state where key = 'push'; update public.chat_settings set visible_to = 'everyone', talking = true;
insert into public.chat_rooms (kind, club_id) values ('club', 91001), ('club', 91002);
create function pg_temp.club(id bigint default 91001) returns bigint language sql as $$ select r.id from public.chat_rooms r where r.club_id = $1 $$;
create function pg_temp.general() returns bigint language sql as $$ select r.id from public.chat_rooms r where r.kind = 'general' $$;
create function pg_temp.write(room bigint, first int, last int, ago interval default '5 minutes') returns void language sql as $$
    insert into public.chat_messages (room_id, user_id, body, created_at) select room, pg_temp.u(n), 'hi', now() - ago from generate_series(first, last) n $$;
create function pg_temp.told() returns text language sql as $$ select coalesce(string_agg(pg_temp.n(user_id), ' ' order by user_id), 'none') from public.push_queue where message is not null $$;
create function pg_temp.again() returns void language sql as $$ delete from public.push_talks; delete from public.push_queue $$;
delete from public.chat_messages; delete from public.push_devices;
insert into public.chat_members (room_id, user_id) select pg_temp.club(), pg_temp.u(n) from generate_series(21, 50) n where n not in (46);
select pg_temp.add(n, 't' || n) from generate_series(21, 50) n where n <> 45 \g /dev/null
-- 36 to 40: nothing special. 41: switched it off. 42: has read everything. 43: wrote. 44: wrote 40 minutes ago. 45: no device. 46: not a member. 47: read all but the newest, that is one minute old.
insert into public.notification_prefs (user_id, prefs) values (pg_temp.u(41), '{"community_talking": false}'), (pg_temp.u(48), '{"community_talking": true}');
select pg_temp.write(pg_temp.club(), 44, 44, '40 minutes'), pg_temp.write(pg_temp.club(), 21, 33) \g /dev/null
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), '13 people') \g /dev/null
select pg_temp.write(pg_temp.club(), 21, 33), pg_temp.write(pg_temp.club(), 34, 34, '31 minutes'), pg_temp.write(pg_temp.club(), 43, 43) \g /dev/null
insert into public.chat_messages (room_id, body, dedupe_key) values (pg_temp.club(), 'by the app', 'push-test');
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), '14, and one too long ago, and the app') \g /dev/null
select pg_temp.expect(public.push_talking(pg_temp.club(), 'Barça') = 0, 'not a busy room') \g /dev/null
insert into public.chat_messages (room_id, user_id, body, created_at, hidden_at) values (pg_temp.club(), pg_temp.u(35), 'hi', now(), now());
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'a hidden message') \g /dev/null
select pg_temp.write(pg_temp.club(), 35, 35, '29 minutes') \g /dev/null
select pg_temp.expect((select (id, kind, club_id) = (pg_temp.club(), 'club', 91001::bigint) and name is null from public.push_busy_rooms()), 'the 15th') \g /dev/null
update public.chat_reads set last_read_id = (select max(id) from public.chat_messages) where user_id in (pg_temp.u(42), pg_temp.u(47)) and room_id = pg_temp.club();
select pg_temp.write(pg_temp.club(), 21, 21, '60 seconds') \g /dev/null
update public.chat_reads set last_read_id = (select max(id) from public.chat_messages) where user_id = pg_temp.u(42) and room_id = pg_temp.club();
insert into public.chat_reads (room_id, user_id, last_read_id) values (pg_temp.club(), pg_temp.u(46), 0); -- was a member once
select pg_temp.expect(public.push_talking(pg_temp.club(), 'Barça') = 10 and pg_temp.told() = '34 36 37 38 39 40 44 48 49 50', 'who hears of it: ' || pg_temp.told()) \g /dev/null
set local role service_role;
select pg_temp.expect((select count(*) = 10 and bool_and(kind = 'community_talking' and title is null and notification_id is null and not urgent and data = jsonb_build_object('room_id', pg_temp.club(), 'name', 'Barça') and jsonb_array_length(devices) = 1)
    from public.push_claim(100)) and (select count(*) = 0 from public.notifications where kind = 'community_talking'), 'what they get, and no line in the bell') \g /dev/null
reset role;
select pg_temp.expect(public.push_talking(pg_temp.club(), 'Barça') = 0, 'not again at once, also not by a second server') \g /dev/null
-- An hour between two, for all rooms together.
update public.push_talks set sent_at = now() - interval '59 minutes';
select pg_temp.expect(public.push_talking(pg_temp.club(), 'Barça') = 0, '59 minutes later') \g /dev/null
insert into public.chat_reads (room_id, user_id, last_read_id) select pg_temp.general(), pg_temp.u(n), 0 from generate_series(40, 49) n on conflict (room_id, user_id) do update set last_read_id = 0;
select pg_temp.write(pg_temp.general(), 20, 36) \g /dev/null
select pg_temp.expect((select string_agg(kind, ' ') from public.push_busy_rooms()) = 'general club', 'the busiest first') \g /dev/null
select pg_temp.expect(public.push_talking(pg_temp.general(), 'General') = 4 and pg_temp.told() = '42 43 46 47', 'only who hasn''t heard anything for an hour, and has opened General: ' || pg_temp.told()) \g /dev/null
delete from public.push_queue; update public.push_talks set sent_at = now() - interval '61 minutes';
select pg_temp.expect(public.push_talking(pg_temp.general(), 'General') = 8, 'an hour later') \g /dev/null
-- 7 in 24 hours.
select pg_temp.again() \g /dev/null
insert into public.push_talks (user_id, room_id, sent_at) select pg_temp.u(n), 1, now() - make_interval(hours => h + case when n = 42 and h = 7 then 18 else 1 end) from (values (40), (42)) x (n), generate_series(1, 7) h;
insert into public.push_talks (user_id, room_id, sent_at) values (pg_temp.u(60), 1, now() - interval '49 hours');
select public.push_talking(pg_temp.general(), 'General') \g /dev/null
select pg_temp.expect(pg_temp.told() = '42 43 44 46 47 48 49', 'the 8th in a day: ' || pg_temp.told()) \g /dev/null
select pg_temp.expect((select count(*) = 0 from public.push_talks where user_id = pg_temp.u(60)), 'old ones go') \g /dev/null
-- The numbers can be changed, within limits.
select pg_temp.again(), pg_temp.setting('{"people": 18}') \g /dev/null
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), '18 people') \g /dev/null
select pg_temp.setting('{"people": 1, "minutes": 100000, "gap": 0, "per_day": 99}'), pg_temp.write(pg_temp.club(91002), 21, 22) \g /dev/null
select pg_temp.expect((select count(*) = 2 from public.push_busy_rooms()), 'never fewer than 3 people') \g /dev/null
select pg_temp.setting('{"minutes": 5}') \g /dev/null
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'in 5 minutes') \g /dev/null
select pg_temp.setting('{}'), pg_temp.write(pg_temp.general(), 21, 36, '1 minute') \g /dev/null
-- Who can't see Community, and rooms that nobody should be called to.
update public.chat_settings set visible_to = 'moderators'; update auth.users set raw_app_meta_data = '{"role": "moderator"}' where id = pg_temp.u(49);
select public.push_talking(pg_temp.general(), 'General') \g /dev/null
select pg_temp.expect(pg_temp.told() = '49', 'who can see Community: ' || pg_temp.told()) \g /dev/null
update public.chat_settings set visible_to = 'everyone', talking = false;
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), '"People are talking" is off for everyone') \g /dev/null
update public.chat_settings set talking = true; select pg_temp.setting('{"on": false}') \g /dev/null
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'phone notifications are off for everyone') \g /dev/null
select pg_temp.setting('{"on": true}') \g /dev/null
update public.chat_rooms set state = 'read_only' where kind = 'general'; update public.chat_rooms set state = 'closed' where club_id = 91001;
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'rooms where nobody can write') \g /dev/null
insert into public.chat_rooms (kind, name, external_match_id, home_team_id, away_team_id, kickoff) values ('match', 'A vs B', 91003, 1, 2, now() - interval '1 hour');
create function pg_temp.match_room() returns bigint language sql as $$ select r.id from public.chat_rooms r where r.external_match_id = 91003 $$;
select pg_temp.write(pg_temp.match_room(), 21, 36), pg_temp.again() \g /dev/null
insert into public.chat_reads (room_id, user_id, last_read_id) values (pg_temp.match_room(), pg_temp.u(50), 0);
select pg_temp.expect(public.push_talking(pg_temp.match_room(), 'A vs B') = 1 and pg_temp.told() = '50', 'a match room: who has opened it') \g /dev/null
update public.chat_rooms set ended_at = now() where external_match_id = 91003;
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'its match is over') \g /dev/null
update public.chat_rooms set ended_at = null, kickoff = now() - interval '4 hours' where external_match_id = 91003;
select pg_temp.expect((select count(*) = 0 from public.push_busy_rooms()), 'over for lack of time') \g /dev/null

-- 5. If the queue fails, the notification is still saved.
alter table public.push_queue rename to push_queue_gone;
set local client_min_messages = error;
select pg_temp.tell(50, 'result', 'broken') \g /dev/null
alter table public.push_queue_gone rename to push_queue;
select pg_temp.expect((select count(*) = 1 from public.notifications where dedupe_key = 'broken') and (select count(*) = 0 from public.push_queue where notification_id is not null), 'the notification is saved') \g /dev/null

-- 6. Running the file again keeps everything. Browsers get nothing. An account takes everything with it.
\ir ../../supabase_push.sql
select pg_temp.expect(pg_temp.devices(50) = 't50' and pg_temp.told() = '50' and (select count(*) > 0 from public.push_talks), 'a second run') \g /dev/null
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array['select * from public.push_devices', 'delete from public.push_devices', 'select * from public.push_queue', 'select * from public.push_counts', 'select * from public.push_talks',
            'select public.push_device_add(gen_random_uuid(), ''https://x'', ''k'', ''a'', ''d'')', 'select * from public.push_claim(1)', 'select public.push_report(''{}'', ''{}'', 1)',
            'select * from public.push_numbers()', 'select * from public.push_busy_rooms()', 'select public.push_talking(1, ''x'')'] loop
            begin
                execute what;
                raise exception 'TEST FAILED: % may: %', who, what using errcode = 'TF001';
            exception when insufficient_privilege then null;
            end;
        end loop;
        reset role;
    end loop;
end $$;
-- However Postgres plans it, no more is taken than asked for. While it believes that the queue is empty, it goes through it once per row.
delete from public.push_queue;
set local enable_hashjoin = off; set local enable_mergejoin = off; set local enable_material = off; set local enable_hashagg = off; set local enable_sort = off;
select pg_temp.tell(50, 'result', 'many' || i) from generate_series(1, 40) i \g /dev/null
select pg_temp.expect((select count(*) from public.push_claim(5)) = 5 and pg_temp.waiting() = 35, 'five are five') \g /dev/null
select pg_temp.expect((select count(*) from public.push_claim(100)) = 35 and pg_temp.waiting() = 0, 'and then the rest') \g /dev/null
reset enable_hashjoin; reset enable_mergejoin; reset enable_material; reset enable_hashagg; reset enable_sort;
delete from auth.users where id = pg_temp.u(50);
select pg_temp.expect(pg_temp.devices(50) = 'none' and pg_temp.told() = 'none' and (select count(*) = 0 from public.push_talks where user_id = pg_temp.u(50)), 'an account takes everything with it') \g /dev/null

rollback;
