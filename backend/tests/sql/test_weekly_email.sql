-- FIFA-IQ: the weekly email (supabase_weekly_email.sql). Runs in CI (backend/tests/sql/run.sh).
-- Rolled back; fails loudly with "TEST FAILED". Every function takes the time, so weeks pass in here.

begin;
set local time zone 'UTC'; -- dates without a time are read in it

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('fb000000-0000-0000-0000-00000000' || lpad(n::text, 4, '0'))::uuid $$;
create function pg_temp.n(u uuid) returns int language sql immutable as $$ select right(u::text, 4)::int $$;
create function pg_temp.person(n int, club jsonb default '{"id": 81, "name": "FC Barcelona", "league": "La Liga"}', confirmed timestamptz default '2026-01-01') returns void language sql as $$
    insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values (pg_temp.u(n), 'mail' || n || '@example.invalid', confirmed, jsonb_build_object('favorites', jsonb_build_object('club', club))) $$;
/** Who is next, in order. */
create function pg_temp.due(at timestamptz, most int default 100, skip bigint[] default '{}') returns text language sql as $$
    select coalesce(string_agg(pg_temp.n(d.user_id)::text, ' ' order by d.n), 'nobody') from (select *, row_number() over () as n from public.email_due(most, skip, at)) d $$;
create function pg_temp.claim(n int, monday date, at timestamptz, sort text default 'weekly') returns text language sql as $$
    select answer from public.email_claim(pg_temp.u(n), monday, sort, 81, 'goal', 1, at) $$;
create function pg_temp.choice(n int) returns public.email_choices language sql as $$ select c from public.email_choices c where user_id = pg_temp.u(n) $$;
create function pg_temp.switch(value jsonb) returns void language sql as $$
    insert into public.notifier_state (key, value) values ('weekly_email', value) on conflict (key) do update set value = excluded.value $$;

delete from public.email_sends; delete from public.email_choices; delete from public.notifier_state where key = 'weekly_email';
select pg_temp.person(n) from generate_series(1, 9) n \g /dev/null
set local role service_role;

-- 1. Without a yes nothing is sent. 4 January 2027 is a Monday, and the first of its month; Dhaka is 6 hours ahead of UTC.
select pg_temp.switch('{"on": true, "since": "2026-12-01T00:00:00Z"}') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 06:00Z') = 'nobody', 'nobody has chosen anything') \g /dev/null
select pg_temp.expect(public.email_choose(pg_temp.u(1), 'off', 'dashboard', 'Asia/Dhaka', '2026-12-30') = 'off', 'no, thanks') \g /dev/null
select pg_temp.expect((pg_temp.choice(1)).consent_at is null and (pg_temp.choice(1)).answered_at = '2026-12-30', 'is remembered, and is no yes') \g /dev/null
select pg_temp.expect(public.email_choose(pg_temp.u(2), 'weekly', 'dashboard', 'Asia/Dhaka', '2026-12-30') = 'weekly', 'yes') \g /dev/null
select pg_temp.expect((c.consent_at, c.consent_place, c.time_zone, c.since) = ('2026-12-30'::timestamptz, 'dashboard', 'Asia/Dhaka', '2026-12-30'::timestamptz), 'with when, where and the time zone')
from pg_temp.choice(2) c \g /dev/null
select pg_temp.expect(char_length((pg_temp.choice(1)).token) = 64 and (pg_temp.choice(1)).token <> (pg_temp.choice(2)).token, 'long tokens, each its own') \g /dev/null
select pg_temp.expect(public.email_choose(pg_temp.u(2), 'off', 'welcome', 'Asia/Dhaka') = 'weekly', 'a "no" to a question that is still open elsewhere stops nothing') \g /dev/null
do $$ begin
    update public.email_choices set frequency = 'weekly' where user_id = pg_temp.u(1);
    raise exception 'TEST FAILED: an email without a yes' using errcode = 'TF001';
exception when check_violation then null; end $$;

-- 2. 08:00 where they are, Monday to Friday.
select pg_temp.expect(pg_temp.due('2027-01-04 01:59Z') = 'nobody', '07:59 in Dhaka') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 02:00Z') = '2', '08:00 in Dhaka') \g /dev/null
select pg_temp.expect((select (monday, club_id, league, frequency, time_zone) = ('2027-01-04'::date, 81::bigint, 'La Liga', 'weekly', 'Asia/Dhaka') from public.email_due(5, '{}', '2027-01-04 17:00Z')), 'later that day too') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 19:00Z') = 'nobody', 'not in the night to Tuesday') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-08 02:00Z') = '2', 'Friday') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-09 05:00Z') = 'nobody' and pg_temp.due('2027-01-10 05:00Z') = 'nobody', 'not at the weekend') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 02:00Z', 5, '{57,81}') = 'nobody', 'not a club that can''t be loaded') \g /dev/null
-- Summer time in Madrid starts on 28 March and in New York on 14 March 2027.
select public.email_choose(pg_temp.u(3), 'weekly', 'settings', 'Europe/Madrid', '2027-03-01'), public.email_choose(pg_temp.u(4), 'weekly', 'settings', 'America/New_York', '2027-03-01') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-03-22 06:59Z') !~ '3' and pg_temp.due('2027-03-22 07:00Z') ~ '3', 'Madrid in winter') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-03-29 05:59Z') !~ '3' and pg_temp.due('2027-03-29 06:00Z') ~ '3', 'and in summer') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-03-08 12:59Z') !~ '4' and pg_temp.due('2027-03-08 13:00Z') ~ '4', 'New York in winter') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-03-15 11:59Z') !~ '4' and pg_temp.due('2027-03-15 12:00Z') ~ '4', 'and in summer') \g /dev/null
select public.email_choose(pg_temp.u(3), 'off', 'settings', 'Europe/Madrid'), public.email_choose(pg_temp.u(4), 'off', 'settings', 'America/New_York') \g /dev/null
-- A time zone that isn't one is UTC.
select public.email_choose(pg_temp.u(5), 'weekly', 'settings', 'Mars/Olympus', '2026-12-30') \g /dev/null
select pg_temp.expect((pg_temp.choice(5)).time_zone = 'UTC', 'UTC') \g /dev/null
update public.email_choices set time_zone = 'Gone/Zone' where user_id = pg_temp.u(5);
select pg_temp.expect(pg_temp.due('2027-01-04 07:59Z') = '2' and pg_temp.due('2027-01-04 08:00Z') = '2 5', 'also one that Postgres has forgotten') \g /dev/null

-- 3. Who isn't written to: no yes before that Monday, no club, no confirmed address, or it is switched off.
select public.email_choose(pg_temp.u(5), 'off', 'settings', 'UTC') \g /dev/null
select public.email_choose(pg_temp.u(6), 'weekly', 'settings', 'UTC', '2027-01-04 08:01Z') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-05 09:00Z') = '2' and pg_temp.due('2027-01-11 09:00Z') ~ '6', 'a yes on Monday at 08:01 is for the next Monday') \g /dev/null
select public.email_choose(pg_temp.u(6), 'off', 'settings', 'UTC') \g /dev/null
reset role;
update auth.users set email_confirmed_at = null where id = pg_temp.u(2);
select pg_temp.expect(pg_temp.due('2027-01-04 09:00Z') = 'nobody' and pg_temp.claim(2, '2027-01-04', '2027-01-04 09:00Z') = 'gone', 'an address that isn''t confirmed') \g /dev/null
update auth.users set email_confirmed_at = now(), raw_user_meta_data = '{"favorites": {"club": null}}' where id = pg_temp.u(2);
select pg_temp.expect(pg_temp.due('2027-01-04 09:00Z') = 'nobody', 'no club') \g /dev/null
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": "81; drop"}}}' where id = pg_temp.u(2);
select pg_temp.expect(pg_temp.due('2027-01-04 09:00Z') = 'nobody', 'a club that is no number') \g /dev/null
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": 1e300}}}' where id = pg_temp.u(2);
select pg_temp.expect(pg_temp.due('2027-01-04 09:00Z') = 'nobody', 'or much too big a one') \g /dev/null
update auth.users set raw_user_meta_data = '{"favorites": {"club": {"id": 81, "league": "La Liga"}}}', email = 'new@example.invalid' where id = pg_temp.u(2);
set local role service_role;
select pg_temp.switch('{"on": false, "since": "2026-12-01T00:00:00Z"}') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 09:00Z') = 'nobody' and pg_temp.claim(2, '2027-01-04', '2027-01-04 09:00Z') = 'gone', 'switched off') \g /dev/null
select pg_temp.switch('{"on": true, "since": "2027-01-05T09:00:00Z"}') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-05 10:00Z') = 'nobody' and pg_temp.due('2027-01-11 10:00Z') = '2', 'switched on on a Tuesday: from the next Monday') \g /dev/null
select pg_temp.switch('{"on": true, "since": "2027-01-04T09:00:00Z"}') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 10:00Z') = '2', 'on a Monday: at once') \g /dev/null

-- 4. Never twice.
create temp table got as select * from public.email_claim(pg_temp.u(2), '2027-01-04', 'weekly', 81, 'goal', 1, '2027-01-04 10:00Z');
select pg_temp.expect((select answer = 'ok' and address = 'new@example.invalid' and token = (pg_temp.choice(2)).token from got), 'claimed, with the address of this moment') \g /dev/null
select pg_temp.expect(pg_temp.claim(2, '2027-01-04', '2027-01-04 10:00Z') = 'had', 'the other server') \g /dev/null
select pg_temp.expect((select address is null and token is null from public.email_claim(pg_temp.u(2), '2027-01-04', 'weekly', 81, 'goal', 1, '2027-01-04 10:00Z')), 'gets no address') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 10:01Z') = 'nobody', 'and nobody is next') \g /dev/null
select public.email_report((select id from got), 'refused') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 10:01Z') = '2', 'refused by Brevo: still their turn') \g /dev/null
select pg_temp.expect(pg_temp.claim(2, '2027-01-04', '2027-01-04 10:02Z') = 'ok', 'claimed, and the server stops') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 10:11Z') = 'nobody' and (select state = 'claimed' from public.email_sends), 'for 10 minutes') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-04 10:13Z') = 'nobody', 'then') \g /dev/null
select pg_temp.expect((select state = 'unknown' from public.email_sends), 'it is unknown') \g /dev/null
select public.email_report((select id from public.email_sends), 'sent') \g /dev/null
select pg_temp.expect((select state = 'unknown' from public.email_sends) and pg_temp.due('2027-01-08 10:13Z') = 'nobody', 'and stays it') \g /dev/null
select public.email_choose(pg_temp.u(2), 'monthly', 'settings', 'Asia/Dhaka', '2027-01-04 11:00Z') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-01-05 10:00Z') = 'nobody', 'nor does another frequency bring a second one') \g /dev/null

-- 5. Monthly: the first Monday of a month, and its week.
select pg_temp.expect(pg_temp.due('2027-01-11 10:00Z') = 'nobody' and pg_temp.due('2027-01-25 10:00Z') = 'nobody', 'not every Monday') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-02-01 01:00Z') = 'nobody' and pg_temp.due('2027-02-01 02:00Z') = '2' and pg_temp.due('2027-02-04 02:00Z') = '2', '1 February') \g /dev/null
select pg_temp.expect(pg_temp.due('2027-05-03 02:00Z') = '2' and pg_temp.due('2027-06-07 02:00Z') = '2' and pg_temp.due('2027-06-14 02:00Z') = 'nobody', '3 May, 7 June') \g /dev/null

-- 6. The links.
delete from public.email_choices where user_id <> pg_temp.u(2);
select pg_temp.expect(public.email_link('nobody has this', 'off') is null, 'a wrong token') \g /dev/null
select pg_temp.expect(public.email_link((pg_temp.choice(2)).token, 'off', '2027-01-06') = 'off' and (pg_temp.choice(2)).stopped_at = '2027-01-06', 'unsubscribed') \g /dev/null
select pg_temp.expect((pg_temp.choice(2)).consent_at = '2026-12-30' and pg_temp.due('2027-02-01 02:00Z') = 'nobody', 'nothing comes; when they had said yes stays') \g /dev/null
select public.email_link((pg_temp.choice(2)).token, 'off', '2027-01-07') \g /dev/null
select pg_temp.expect((pg_temp.choice(2)).stopped_at = '2027-01-06', 'once more changes nothing') \g /dev/null
select pg_temp.expect((public.email_numbers('2027-01-20') ->> 'unsubscribed')::int = 1 and (public.email_numbers('2027-03-20') ->> 'unsubscribed')::int = 0, 'in the last 30 days') \g /dev/null
select pg_temp.expect(public.email_link((pg_temp.choice(2)).token, 'back', '2027-01-08') = 'monthly', 'back on, as before') \g /dev/null
select pg_temp.expect((c.consent_at, c.consent_place, c.time_zone, c.stopped_at is null) = ('2027-01-08'::timestamptz, 'link', 'Asia/Dhaka', true), 'a new yes, from the link') from pg_temp.choice(2) c \g /dev/null
select public.email_choose(pg_temp.u(7), 'weekly', 'welcome', 'Asia/Dhaka', '2027-01-01') \g /dev/null
select pg_temp.expect(public.email_link((pg_temp.choice(7)).token, 'monthly', '2027-01-05') = 'monthly' and (pg_temp.choice(7)).consent_place = 'welcome', 'once a month') \g /dev/null
select pg_temp.expect(public.email_choose(pg_temp.u(7), 'monthly', 'settings', 'Europe/London', '2027-01-06') = 'monthly' and (pg_temp.choice(7)).since = '2027-01-05' and (pg_temp.choice(7)).time_zone = 'Europe/London', 'saved again: only the time zone') \g /dev/null

-- 7. Tests: also while it is switched off, a minute apart, and counted.
delete from public.email_sends;
select pg_temp.switch('{"on": false}') \g /dev/null
select pg_temp.expect(pg_temp.claim(8, null, '2027-01-12 10:00Z', 'test') = 'ok' and (pg_temp.choice(8)).frequency = 'off', 'a test') \g /dev/null
select pg_temp.expect(pg_temp.claim(8, null, '2027-01-12 10:00:59Z', 'test') = 'wait' and pg_temp.claim(9, null, '2027-01-12 10:00:59Z', 'test') = 'ok', 'a minute for each') \g /dev/null
select pg_temp.expect(pg_temp.claim(8, null, '2027-01-12 10:01:01Z', 'test') = 'ok', 'then again') \g /dev/null
select pg_temp.expect((public.email_numbers('2027-01-12 11:00Z') ->> 'day')::int = 3, 'counted') \g /dev/null
select pg_temp.expect(pg_temp.claim(99, null, '2027-01-12 10:00Z', 'test') = 'gone', 'without an account') \g /dev/null

-- 8. 1,500 readers over two weeks: 240 in any 24 hours, nobody twice, and who had to do without goes first.
delete from public.email_sends; delete from public.email_choices;
reset role;
select pg_temp.person(n) from generate_series(1001, 2500) n \g /dev/null
set local role service_role;
select pg_temp.switch('{"on": true, "since": "2027-01-01T00:00:00Z"}') \g /dev/null
insert into public.email_choices (user_id, frequency, time_zone, since, consent_at, consent_place)
select pg_temp.u(n), 'weekly', (array['Asia/Dhaka', 'Europe/Madrid', 'America/New_York'])[1 + n % 3], '2027-01-01', '2027-01-01', 'dashboard' from generate_series(1001, 2500) n;
create function pg_temp.one_week(start timestamptz) returns void language plpgsql as $$
declare
    r record;
    at timestamptz;
    got record;
begin
    for step in 0 .. 7 * 24 loop -- every hour, as long as there is somebody
        at := start + step * interval '1 hour';
        for r in select * from public.email_due(300, '{}', at) loop
            select * into got from public.email_claim(r.user_id, r.monday, r.frequency, r.club_id, 'goal', 1, at);
            perform pg_temp.expect(got.answer = 'ok', 'who is next can be claimed: ' || got.answer);
            perform public.email_report(got.id, 'sent');
        end loop;
    end loop;
end $$;
select pg_temp.one_week('2027-01-03 12:00Z') \g /dev/null
select pg_temp.expect(n = 1200, '5 days with 240: ' || n) from (select count(*) as n from public.email_sends where period = '2027-01-04') x \g /dev/null
create temp table without as select c.user_id from public.email_choices c where not exists (select 1 from public.email_sends s where s.user_id = c.user_id);
select pg_temp.one_week('2027-01-10 12:00Z') \g /dev/null
select pg_temp.expect(max(n) <= 240, 'never more than 240 in 24 hours: ' || max(n))
from (select count(*) over (order by claimed_at range between interval '23 hours 59 minutes' preceding and current row) as n from public.email_sends) x \g /dev/null
select pg_temp.expect(count(*) = 300 and max(place) <= 300, 'the 300 went first: ' || max(place))
from (select user_id, row_number() over (order by id) as place from public.email_sends where period = '2027-01-11') s join without using (user_id) \g /dev/null
select pg_temp.expect(bool_and(extract(isodow from clock) <= 5 and clock::time >= '08:00'), 'always after 08:00 where they are')
from (select s.claimed_at at time zone c.time_zone as clock from public.email_sends s join public.email_choices c using (user_id)) x \g /dev/null
select pg_temp.expect((public.email_numbers('2027-01-16') ->> 'sent')::int = 1200 and (public.email_numbers('2027-01-16') ->> 'weekly')::int = 1500, 'the numbers') \g /dev/null

-- 9. Nobody else, and nothing stays of a deleted account.
do $$
declare who text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        begin
            perform 1 from public.email_choices;
            raise exception 'TEST FAILED: % reads the choices', who using errcode = 'TF001';
        exception when insufficient_privilege then null; end;
        begin
            perform public.email_link('x', 'off');
            raise exception 'TEST FAILED: % uses a link', who using errcode = 'TF001';
        exception when insufficient_privilege then null; end;
        begin
            insert into storage.objects (bucket_id, name) values ('email-art', 'x.png');
            raise exception 'TEST FAILED: % writes a picture', who using errcode = 'TF001';
        exception when insufficient_privilege then null; end;
    end loop;
end $$;
reset role;
delete from auth.users where id = pg_temp.u(1001);
select pg_temp.expect(not exists (select 1 from public.email_choices where user_id = pg_temp.u(1001)) and not exists (select 1 from public.email_sends where user_id = pg_temp.u(1001)), 'a deleted account') \g /dev/null

rollback;
