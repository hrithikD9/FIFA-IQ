-- FIFA-IQ: any emoji as a reaction, and unread messages (supabase_community_emoji_unread.sql). Runs in CI
-- (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('d0000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.general() returns bigint language sql as $$ select id from public.chat_rooms where kind = 'general' $$;
/** What this person has unread: "club -1: 2, general: 0". Rooms of the test only. */
create function pg_temp.unread(n int) returns text language sql as $$
    select coalesce(string_agg(case kind when 'club' then 'club ' || room_id else kind end || ': ' || unread, ', ' order by kind, room_id desc), 'none')
    from public.chat_unread(pg_temp.u(n)) $$;
create function pg_temp.say(id bigint, room bigint, n int, at timestamptz default now()) returns void language sql as $$
    insert into public.chat_messages (id, room_id, user_id, body, created_at) overriding system value values (id, room, pg_temp.u(n), 'message ' || id, at) $$;
/** "" if it can be saved, else the error's code. */
create function pg_temp.react(sign text) returns text language plpgsql as $$
begin
    insert into public.chat_reactions (message_id, user_id, emoji) values (900001, pg_temp.u(2), sign)
    on conflict (message_id, user_id) do update set emoji = excluded.emoji;
    return '';
exception when check_violation then return sqlstate;
end $$;

insert into auth.users (id, email) select pg_temp.u(n), 'unread' || n || '@example.invalid' from generate_series(1, 4) n;
insert into public.chat_rooms (id, kind, club_id) overriding system value values (-1, 'club', 900001), (-2, 'club', 900002);
delete from public.chat_messages where room_id = pg_temp.general();
select pg_temp.say(900001, pg_temp.general(), 1) \g /dev/null

-- 1. Emoji: the five names, and anything that can be one. Old reactions stay.
select pg_temp.expect(pg_temp.react(s) = '', 'refused: ' || s) from unnest(array[
    'ball', 'fire', 'clap', 'laugh', 'wow', '🎉', '👍🏽', '❤️', '#️⃣', '1️⃣', '🇧🇩', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '👨‍👩‍👧‍👦', '🧑🏿‍🤝‍🧑🏿', '👩🏻‍❤️‍💋‍👨🏻']) s \g /dev/null
select pg_temp.expect(pg_temp.react(s) = '23514', 'saved: ' || s) from unnest(array[
    '', 'heart', 'Ball', ':)', '1', '<b>', '🎉a', '<🎉>', '🎉 🎉', 'héé', repeat('🎉', 17)]) s \g /dev/null

-- 2. Who was in a room before this file starts at zero, and so does everyone who joins.
select pg_temp.say(900010, -1, 1), pg_temp.say(900011, -1, 1) \g /dev/null
drop trigger chat_members_joined on public.chat_members;
insert into public.chat_members (room_id, user_id) values (-1, pg_temp.u(2));
select pg_temp.expect(pg_temp.unread(2) = 'none', 'before: ' || pg_temp.unread(2)) \g /dev/null
\ir ../../supabase_community_emoji_unread.sql
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 0', 'an old member: ' || pg_temp.unread(2)) \g /dev/null
insert into public.chat_members (room_id, user_id) values (-1, pg_temp.u(3)), (-2, pg_temp.u(3));
select pg_temp.expect(pg_temp.unread(3) = 'club -1: 0, club -2: 0', 'a new member: ' || pg_temp.unread(3)) \g /dev/null
select pg_temp.expect(pg_temp.unread(4) = 'none', 'someone without a room: ' || pg_temp.unread(4)) \g /dev/null

-- What counts: messages by others that everyone sees, up to 10. A second run of the file, and of the older ones, changes nothing.
select pg_temp.say(900012, -1, 1), pg_temp.say(900013, -1, 2), pg_temp.say(900014, -1, 1), pg_temp.say(900015, -1, 1), pg_temp.say(900016, -1, 1, now() - interval '31 days') \g /dev/null
update public.chat_messages set hidden_at = now() where id = 900014;
\ir ../../supabase_community.sql
\ir ../../supabase_community_one_reaction.sql
\ir ../../supabase_community_emoji_unread.sql
\ir ../../supabase_community.sql
\ir ../../supabase_community_one_reaction.sql
select pg_temp.expect(pg_temp.react('🎉') = '' and pg_temp.react('heart') = '23514', 'the older files brought the old check back') \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 2' and pg_temp.unread(3) = 'club -1: 3, club -2: 0', 'counted: ' || pg_temp.unread(2) || ' / ' || pg_temp.unread(3)) \g /dev/null
delete from public.chat_messages where id = 900015;
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 1', 'a deleted message: ' || pg_temp.unread(2)) \g /dev/null
select pg_temp.say(900100 + n, -1, 1) from generate_series(1, 20) n \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 10', 'more than 9: ' || pg_temp.unread(2)) \g /dev/null

-- 3. Marking as read, with the service role: forward only, never past the newest message, in that room only.
set local role service_role;
select public.chat_mark_read(pg_temp.u(2), -1, 900118) \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 2', 'read up to one: ' || pg_temp.unread(2)) \g /dev/null
select public.chat_mark_read(pg_temp.u(2), -1, 900105) \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 2', 'back to an older one: ' || pg_temp.unread(2)) \g /dev/null
select public.chat_mark_read(pg_temp.u(2), -1, 9223372036854775807) \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 0' and pg_temp.unread(3) = 'club -1: 10, club -2: 0', 'read: ' || pg_temp.unread(2) || ' / ' || pg_temp.unread(3)) \g /dev/null
select pg_temp.say(900200, -1, 1) \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 1', 'read past the newest message: ' || pg_temp.unread(2)) \g /dev/null

-- General: from when they first opened it. A club room that they aren't in: nothing is kept.
select public.chat_mark_read(pg_temp.u(2), pg_temp.general(), 900001), public.chat_mark_read(pg_temp.u(2), -2, 1), public.chat_mark_read(pg_temp.u(2), -99, 1) \g /dev/null
select pg_temp.say(900300, pg_temp.general(), 1) \g /dev/null
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 1, general: 1', 'General: ' || pg_temp.unread(2)) \g /dev/null
select pg_temp.expect((select count(*) from public.chat_reads where user_id = pg_temp.u(2)) = 2, 'a row for a room they aren''t in') \g /dev/null
reset role;

-- 4. Leaving, coming back, a closed room, and a deleted account.
delete from public.chat_members where room_id = -1 and user_id = pg_temp.u(2);
select pg_temp.expect(pg_temp.unread(2) = 'general: 1', 'after leaving: ' || pg_temp.unread(2)) \g /dev/null
insert into public.chat_members (room_id, user_id) values (-1, pg_temp.u(2));
select pg_temp.expect(pg_temp.unread(2) = 'club -1: 0, general: 1', 'after coming back: ' || pg_temp.unread(2)) \g /dev/null
insert into public.chat_members (room_id, user_id) values (-1, pg_temp.u(3)) on conflict do nothing; -- they are in it already
select pg_temp.expect(pg_temp.unread(3) = 'club -1: 10, club -2: 0', 'joining twice: ' || pg_temp.unread(3)) \g /dev/null
update public.chat_rooms set state = 'closed' where id = -1;
select pg_temp.expect(pg_temp.unread(3) = 'club -2: 0', 'a closed room: ' || pg_temp.unread(3)) \g /dev/null
delete from auth.users where id = pg_temp.u(3);
select pg_temp.expect(not exists (select 1 from public.chat_reads where user_id = pg_temp.u(3)), 'a deleted account is kept') \g /dev/null

-- 5. Only the backend.
do $$
declare
    who text;
    what text;
begin
    foreach who in array array['anon', 'authenticated'] loop
        execute format('set local role %I', who);
        foreach what in array array[
            'select * from public.chat_reads', 'select * from public.chat_unread(null)', 'select public.chat_mark_read(null, 1, 1)'] loop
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
