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

reset role;

-- 3. Only the backend.
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array[
            'select * from public.chat_alerts', 'select * from public.chat_talking(null)'] loop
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
