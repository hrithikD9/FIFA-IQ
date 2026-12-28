-- FIFA-IQ: goals, countdowns and "Notify me" matches (supabase_live_alerts.sql). Runs in CI (backend/tests/sql/run.sh).
-- Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('f0000000-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.watch(n int, match bigint, starts timestamptz default now() + interval '1 day') returns boolean language sql as $$
    select public.match_watch_add(pg_temp.u(n), match, starts, 'A', 'B', 'La Liga') $$;
/** Who has the notification, by the number of their id. */
create function pg_temp.told(what text) returns text language sql as $$
    select coalesce(string_agg(right(user_id::text, 2)::int::text, ' ' order by user_id), 'none') from public.notifications where dedupe_key = what and dismissed_at is null $$;
create function pg_temp.alert(kind text, key text, match_id bigint, home bigint, away bigint, more jsonb default '{}') returns jsonb language sql as $$
    select jsonb_build_object('kind', kind, 'key', key, 'title', 'T', 'body', 'B', 'link', '/results/' || match_id, 'data', jsonb_build_object('match_id', match_id),
        'match_id', match_id, 'home', home, 'away', away, 'home_image', 'home.svg', 'away_image', 'away.svg', 'international', false) || more $$;
create function pg_temp.send(variadic alerts jsonb[]) returns text language sql as $$
    select string_agg(s.key || '=' || s.sent, ' ' order by s.key) from public.match_alerts_send(to_jsonb(alerts)) s $$;

-- 1 likes club 81; 2 likes 86; 3 the text "81" and not the number, and follows a player of a club with a national team's number; 4 likes the national team 760; 5 follows club 81; 6 a player of 86;
-- 7 follows the national team 760; 8 chose "Notify me" for match 501; 9 likes 81, follows 81 and 86 and chose it too; 10 nothing;
-- 11 to 14 like 81 and switched goals, countdowns, reminders and results off; 15 is 8 with everything off; 16 has settings that aren't an object.
insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(n), 'alert' || n || '@example.invalid', case when favorites is null then '{}' else jsonb_build_object('favorites', favorites::jsonb) end
from (values (1, '{"club": {"id": 81}}'), (2, '{"club": {"id": 86}, "national_team": {"id": 5}}'), (3, '{"club": {"id": "81"}}'), (4, '{"club": {"id": 760}, "national_team": {"id": 760}}'),
    (5, null), (6, null), (7, null), (8, null), (9, '{"club": {"id": 81}}'), (10, '"81"'), (11, '{"club": {"id": 81}}'), (12, '{"club": {"id": 81}}'),
    (13, '{"club": {"id": 81}}'), (14, '{"club": {"id": 81}}'), (15, null), (16, '{"club": {"id": 81}}')) x (n, favorites);
insert into public.follows (user_id, entity_type, entity_id, name, meta) values
    (pg_temp.u(5), 'club', 81, 'A', '{}'), (pg_temp.u(6), 'player', 3, 'P', '{"team_id": 86}'), (pg_temp.u(7), 'national_team', 760, 'N', '{}'),
    (pg_temp.u(9), 'club', 81, 'A', '{}'), (pg_temp.u(9), 'club', 86, 'B', '{}'), (pg_temp.u(10), 'national_team', 81, 'X', '{}'), (pg_temp.u(10), 'player', 81, 'X', '{}'),
    (pg_temp.u(3), 'player', 4, 'P', '{"team_id": 760}');
insert into public.notification_prefs (user_id, prefs) values
    (pg_temp.u(11), '{"goal": false}'), (pg_temp.u(12), '{"countdown": false}'), (pg_temp.u(13), '{"match_reminder": false}'), (pg_temp.u(14), '{"result": false}'),
    (pg_temp.u(15), '{"goal": false, "countdown": false, "match_reminder": false, "result": false}'), (pg_temp.u(16), '"off"');

-- 1. The list: 20 at most, the same match again changes only its data.
set local role service_role;
select pg_temp.expect(pg_temp.watch(8, 501) and pg_temp.watch(9, 501) and pg_temp.watch(15, 501), 'a match can be added') \g /dev/null
select pg_temp.expect((select bool_and(pg_temp.watch(10, 1000 + i)) from generate_series(1, 20) i), '20 matches') \g /dev/null
select pg_temp.expect(not pg_temp.watch(10, 1021), 'the 21st is refused') \g /dev/null
select pg_temp.expect(pg_temp.watch(10, 1001, '2031-01-01T20:00Z'), 'one of the 20 again') \g /dev/null
select pg_temp.expect((select count(*) = 20 and max(kickoff) = '2031-01-01T20:00Z' from public.match_watches where user_id = pg_temp.u(10)), 'still 20, with the new kick-off') \g /dev/null
delete from public.match_watches where user_id = pg_temp.u(10) and match_id = 1002;
select pg_temp.expect(pg_temp.watch(10, 1021), 'there is room again') \g /dev/null

-- 2. A moved kick-off, for everyone who waits for the match. Nothing else changes, and nothing is written if nothing moved.
select pg_temp.expect(public.match_watches_follow('[{"match_id": 501, "kickoff": "2031-02-01T20:00:00Z", "home": "A", "away": "C", "competition": null}, {"match_id": 9, "kickoff": "2031-02-01T20:00:00Z", "home": "A", "away": "C"}, {"match_id": 1003, "kickoff": null, "home": "A", "away": "C"}]') = 3, 'who waits for it') \g /dev/null
select pg_temp.expect((select count(*) = 3 and bool_and(kickoff = '2031-02-01T20:00Z' and away = 'C' and competition is null) from public.match_watches where match_id = 501), 'the new time and names') \g /dev/null
select pg_temp.expect(public.match_watches_follow('[{"match_id": 501, "kickoff": "2031-02-01T20:00:00Z", "home": "A", "away": "C", "competition": null}]') = 0, 'nothing moved') \g /dev/null
select pg_temp.expect(public.match_watches_follow('[]') = 0, 'no matches') \g /dev/null

-- 3. Who gets what.
select pg_temp.expect(pg_temp.send(pg_temp.alert('goal', 'goal:501:1-0', 501, 81, 86), pg_temp.alert('match_reminder', 'live:501', 501, 81, 86),
    pg_temp.alert('result', 'result:501', 501, 81, 86), pg_temp.alert('countdown', 'soon60:501', 501, 81, 86)) = 'goal:501:1-0=10 live:501=11 result:501=11 soon60:501=8', 'how many') \g /dev/null
select pg_temp.expect(pg_temp.told('goal:501:1-0') = '1 2 5 6 8 9 12 13 14 16', 'a goal: ' || pg_temp.told('goal:501:1-0')) \g /dev/null
select pg_temp.expect(pg_temp.told('live:501') = '1 2 5 6 8 9 11 12 14 15 16', 'the kick-off: ' || pg_temp.told('live:501')) \g /dev/null
select pg_temp.expect(pg_temp.told('result:501') = '1 2 5 6 8 9 11 12 13 15 16', 'the result: ' || pg_temp.told('result:501')) \g /dev/null
select pg_temp.expect(pg_temp.told('soon60:501') = '1 2 8 9 11 13 14 16', 'the countdown: ' || pg_temp.told('soon60:501')) \g /dev/null
-- The logo of their team, or the one that comes with the alert.
select pg_temp.expect((select string_agg(coalesce(image, '-'), ' ' order by user_id) from public.notifications where dedupe_key = 'result:501' and user_id in (pg_temp.u(1), pg_temp.u(2), pg_temp.u(5), pg_temp.u(6), pg_temp.u(8), pg_temp.u(9)))
    = 'home.svg away.svg home.svg away.svg - home.svg', 'the logos') \g /dev/null
select pg_temp.send(pg_temp.alert('goal', 'goal:501:2-0', 501, 81, 86, '{"image": "scored.svg"}')) \g /dev/null
select pg_temp.expect((select bool_and(image = 'scored.svg' and title = 'T' and body = 'B' and link = '/results/501' and data = '{"match_id": 501}' and read_at is null) from public.notifications where dedupe_key = 'goal:501:2-0'), 'what it says') \g /dev/null
-- National teams: not the clubs with the same number, and no countdown for a favourite national team.
select pg_temp.expect(pg_temp.send(pg_temp.alert('goal', 'goal:601:1-0', 601, 760, 81, '{"international": true}'), pg_temp.alert('countdown', 'soon60:601', 601, 760, 81, '{"international": true}')) = 'goal:601:1-0=3 soon60:601=0', 'a match of national teams') \g /dev/null
select pg_temp.expect(pg_temp.told('goal:601:1-0') = '4 7 10', 'who hears of it: ' || pg_temp.told('goal:601:1-0')) \g /dev/null
-- Again, by a second server: nobody gets it twice. Somebody who is new to it does.
insert into public.follows (user_id, entity_type, entity_id, name) values (pg_temp.u(10), 'club', 86, 'B');
select pg_temp.expect(pg_temp.send(pg_temp.alert('goal', 'goal:501:1-0', 501, 81, 86)) = 'goal:501:1-0=1', 'twice') \g /dev/null
select pg_temp.expect(pg_temp.send(pg_temp.alert('goal', 'goal:777:1-0', 777, 7771, 7772)) = 'goal:777:1-0=0', 'nobody''s match') \g /dev/null
select pg_temp.expect((select count(*) from public.match_alerts_send('[]')) = 0, 'no alerts') \g /dev/null

-- 4. The match is over: the result stays, and what others have about other matches.
insert into public.notifications (user_id, kind, title, link, dedupe_key, dismissed_at) values
    (pg_temp.u(1), 'schedule_change', 'T', '/results/501', 'status:501:suspended', null), (pg_temp.u(2), 'goal', 'T', '/results/501', 'goal:501:9-9', '2030-01-01');
select pg_temp.expect(public.match_alerts_over('{501, 999}') = 11 + 10 + 11 + 8, 'how many lines go') \g /dev/null
select pg_temp.expect((select string_agg(distinct dedupe_key, ' ' order by dedupe_key) from public.notifications where link = '/results/501' and dismissed_at is null) = 'result:501 status:501:suspended', 'one line stays') \g /dev/null
select pg_temp.expect((select bool_and(read_at is not null) from public.notifications where link = '/results/501' and dismissed_at = now()), 'they don''t count as unread') \g /dev/null
select pg_temp.expect((select dismissed_at from public.notifications where dedupe_key = 'goal:501:9-9') = '2030-01-01', 'one they had deleted') \g /dev/null
select pg_temp.expect(pg_temp.told('goal:601:1-0') = '4 7 10', 'another match') \g /dev/null
select pg_temp.expect((select count(*) = 20 and bool_and(match_id <> 501) from public.match_watches), 'nobody waits for it, and other lists stay') \g /dev/null
select pg_temp.expect(pg_temp.send(pg_temp.alert('goal', 'goal:501:2-0', 501, 81, 86)) = 'goal:501:2-0=1', 'only who is new to it gets it again') \g /dev/null
select pg_temp.expect(public.match_alerts_over('{501}') = 1 and public.match_alerts_over('{501}') = 0 and public.match_alerts_over('{}') = 0, 'again') \g /dev/null

-- 5. Running the file again keeps everything. Browsers get nothing. An account takes its list with it.
reset role;
\ir ../../supabase_live_alerts.sql
select pg_temp.expect((select count(*) from public.match_watches) = 20 and pg_temp.told('goal:601:1-0') = '4 7 10', 'a second run') \g /dev/null
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array['select * from public.match_watches', 'delete from public.match_watches', 'select public.match_watch_add(gen_random_uuid(), 1, now(), ''A'', ''B'', null)',
            'select public.match_watches_follow(''[]'')', 'select * from public.match_alerts_send(''[]'')', 'select public.match_alerts_over(''{1}'')'] loop
            begin
                execute what;
                raise exception 'TEST FAILED: % may: %', who, what using errcode = 'TF001';
            exception when insufficient_privilege then null;
            end;
        end loop;
        reset role;
    end loop;
end $$;
delete from auth.users where id = pg_temp.u(10);
select pg_temp.expect((select count(*) from public.match_watches) = 0, 'an account takes its list with it') \g /dev/null

rollback;
