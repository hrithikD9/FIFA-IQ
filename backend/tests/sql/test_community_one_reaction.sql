-- FIFA-IQ: one reaction per person and message (supabase_community_one_reaction.sql): what it keeps, and how the backend
-- replaces one. Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('d0000000-0000-0000-0000-00000000000' || n)::uuid $$;
/** Every reaction to the test's messages: "message:person emoji". */
create function pg_temp.given() returns text language sql as $$
    select string_agg(message_id || ':' || right(user_id::text, 1) || ' ' || emoji, ', ' order by message_id, user_id, emoji) from public.chat_reactions where message_id < 0 $$;

insert into auth.users (id, email) select pg_temp.u(n), 'react' || n || '@example.invalid' from generate_series(1, 3) n;
insert into public.chat_messages (id, room_id, user_id, body) overriding system value
select n, (select id from public.chat_rooms where kind = 'general'), pg_temp.u(1), 'message ' || n from generate_series(-2, -1) n;

-- As it was before the file: several from one person.
drop index public.chat_reactions_one_each;
insert into public.chat_reactions (message_id, user_id, emoji, created_at) values
    (-2, pg_temp.u(2), 'wow', '2026-12-27 10:00'), (-2, pg_temp.u(2), 'ball', '2026-12-27 10:02'), (-2, pg_temp.u(2), 'fire', '2026-12-27 10:01'),
    (-2, pg_temp.u(3), 'clap', '2026-12-27 10:00'), (-2, pg_temp.u(3), 'laugh', '2026-12-27 10:00'), -- at the same time
    (-1, pg_temp.u(2), 'fire', '2026-12-27 09:00');
\ir ../../supabase_community_one_reaction.sql
select pg_temp.expect(pg_temp.given() = '-2:2 ball, -2:3 laugh, -1:2 fire', 'not only the newest of each person and message: ' || pg_temp.given()) \g /dev/null
\ir ../../supabase_community_one_reaction.sql
select pg_temp.expect(pg_temp.given() = '-2:2 ball, -2:3 laugh, -1:2 fire', 'the second run changed something: ' || pg_temp.given()) \g /dev/null

-- The backend's upsert, with the service role: another emoji replaces the first one.
set local role service_role;
insert into public.chat_reactions (message_id, user_id, emoji) values (-2, pg_temp.u(2), 'wow')
on conflict (message_id, user_id) do update set message_id = excluded.message_id, user_id = excluded.user_id, emoji = excluded.emoji;
select pg_temp.expect(pg_temp.given() = '-2:2 wow, -2:3 laugh, -1:2 fire', 'not replaced: ' || pg_temp.given()) \g /dev/null
reset role;

rollback;
