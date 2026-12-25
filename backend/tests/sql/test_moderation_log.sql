-- FIFA-IQ: moderation log and mutes (supabase_moderation_log.sql).
-- Only the backend can use the tables; a log entry outlives its comment; deleting a login erases
-- the person's text, their name in the log and their mute.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails with "TEST FAILED".

begin;

create function pg_temp.fan(n int) returns uuid language sql as $$
    select ('e1000000-0000-0000-0000-00000000000' || n)::uuid
$$;
/** The error code of a statement run as this role, or "none". */
create function pg_temp.error_as(who text, statement text) returns text language plpgsql as $$
begin
    execute format('set local role %I', who);
    execute statement;
    reset role;
    return 'none';
exception when others then return sqlstate; -- also undoes the role
end;
$$;
create function pg_temp.check_that(ok boolean, what text) returns void language plpgsql as $$
begin
    if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if;
end;
$$;

insert into auth.users (id) select pg_temp.fan(n) from generate_series(1, 3) n;

-- The backend (service role) writes: fan 1 moderates fan 2 and fan 3, and fan 2 once moderated fan 3.
set local role service_role;
insert into public.match_comments (id, external_match_id, user_id, body, author_name) values (-1, -40, pg_temp.fan(2), 'Rude words', 'Fan 2');
insert into public.moderation_log (actor_id, action, target_user_id, comment_id, external_match_id, comment_text, muted_until) values
    (pg_temp.fan(1), 'remove_comment', pg_temp.fan(2), -1, -40, 'Rude words', null),
    (pg_temp.fan(1), 'mute', pg_temp.fan(3), -2, -40, 'Other words', now() + interval '1 day'),
    (pg_temp.fan(2), 'keep_comment', pg_temp.fan(3), -3, -40, 'Fine words', null);
-- Announcements by fan 2: to everyone, and to fan 3. And one to fan 2.
insert into public.moderation_log (actor_id, action, target_user_id, comment_text) values
    (pg_temp.fan(2), 'announce_everyone', null, 'To all'),
    (pg_temp.fan(2), 'announce_user', pg_temp.fan(3), 'To fan 3'),
    (pg_temp.fan(1), 'announce_user', pg_temp.fan(2), 'To fan 2');
insert into public.user_mutes (user_id, muted_until) values (pg_temp.fan(2), now() + interval '1 hour'), (pg_temp.fan(3), now() + interval '1 day');
delete from public.match_comments where id = -1;
select pg_temp.check_that((select comment_text from public.moderation_log where comment_id = -1) = 'Rude words', 'the entry went with its comment') \g /dev/null

-- One mute per user: muting again changes it.
insert into public.user_mutes (user_id, muted_until) values (pg_temp.fan(3), now() + interval '7 days')
    on conflict (user_id) do update set muted_until = excluded.muted_until;
select pg_temp.check_that((select count(*) from public.user_mutes where user_id = pg_temp.fan(3)) = 1, 'two mutes for one user') \g /dev/null
select pg_temp.check_that((select muted_until from public.user_mutes where user_id = pg_temp.fan(3)) = now() + interval '7 days', 'the mute did not change') \g /dev/null
reset role;

-- Browsers can't read or change anything, signed in or not.
select pg_temp.check_that(pg_temp.error_as(who, statement) = '42501', who || ' was allowed: ' || statement)
from unnest(array['anon', 'authenticated']) who,
     unnest(array['moderation_log', 'user_mutes']) t,
     unnest(array[
         'select 1 from public.' || t,
         'delete from public.' || t,
         'insert into public.' || t || ' default values',
         'update public.' || t || ' set created_at = now()'
     ]) statement \g /dev/null
-- The grants are one lock, row-level security the other.
select pg_temp.check_that(relrowsecurity, relname || ' has no row-level security') from pg_class
where oid in ('public.moderation_log'::regclass, 'public.user_mutes'::regclass) \g /dev/null

-- Running the file again keeps everything.
\ir ../../supabase_moderation_log.sql
select pg_temp.check_that((select count(*) from public.moderation_log where external_match_id = -40) = 3, 'a re-run lost entries') \g /dev/null
select pg_temp.check_that((select count(*) from public.user_mutes where user_id in (pg_temp.fan(2), pg_temp.fan(3))) = 2, 'a re-run lost mutes') \g /dev/null

-- Deleting a login as Supabase Auth does: its role has no rights on these tables.
create role test_auth_admin nologin;
grant usage on schema auth to test_auth_admin;
grant select, delete on auth.users to test_auth_admin;
set local role test_auth_admin;
delete from auth.users where id = pg_temp.fan(2);
reset role;
select pg_temp.check_that(
    (select target_user_id is null and comment_text is null and actor_id = pg_temp.fan(1) and action = 'remove_comment'
     from public.moderation_log where comment_id = -1),
    'the deleted person''s text or id is still in the log') \g /dev/null
select pg_temp.check_that(
    (select actor_id is null and target_user_id = pg_temp.fan(3) and comment_text = 'Fine words' from public.moderation_log where comment_id = -3),
    'a moderator''s deleted login changed more than who did it') \g /dev/null
select pg_temp.check_that((select comment_text from public.moderation_log where comment_id = -2) = 'Other words', 'someone else''s text was erased') \g /dev/null
select pg_temp.check_that(
    (select array_agg(comment_text order by id) from public.moderation_log where action like 'announce_%' and actor_id is null)
        = array['To all', 'To fan 3'],
    'the text of an announcement went with its sender') \g /dev/null
select pg_temp.check_that(
    (select comment_text is null from public.moderation_log where action = 'announce_user' and actor_id = pg_temp.fan(1)),
    'the text of an announcement to one person outlived their account') \g /dev/null
select pg_temp.check_that(
    (select array_agg(user_id) from public.user_mutes where user_id in (pg_temp.fan(2), pg_temp.fan(3))) = array[pg_temp.fan(3)],
    'the wrong mutes are left') \g /dev/null

rollback;
