-- FIFA-IQ: hiding reported comments (supabase_comment_moderation.sql).
-- The third report hides a comment from everyone but its author; it stays hidden until all its
-- reports are gone. Runs in CI (backend/tests/sql/run.sh). Rolled back; fails with "TEST FAILED".

begin;

insert into auth.users (id) select ('d0000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 5) n;
insert into public.match_comments (id, external_match_id, user_id, body, author_name)
    select -n, -20, 'd0000000-0000-0000-0000-000000000001', 'Hi', 'Fan 1' from generate_series(1, 3) n;

create function pg_temp.report(comment bigint, reporter int) returns void language sql as $$
    insert into public.comment_reports (comment_id, reporter_id)
        values (comment, ('d0000000-0000-0000-0000-00000000000' || reporter)::uuid) on conflict do nothing
$$;
create function pg_temp.hidden() returns bigint[] language sql as $$
    select coalesce(array_agg(id order by id desc), '{}') from public.match_comments where external_match_id = -20 and hidden_at is not null
$$;
/** How many of the three comments this signed-in user can read through the API. */
create function pg_temp.readable(reader int) returns bigint language plpgsql as $$
declare n bigint;
begin
    perform set_config('request.jwt.claim.sub', 'd0000000-0000-0000-0000-00000000000' || reader, true);
    perform set_config('request.method', 'GET', true); -- as the API does (supabase_comment_privacy.sql)
    set local role authenticated;
    select count(*) into n from public.match_comments where external_match_id = -20;
    reset role;
    return n;
end;
$$;
create function pg_temp.check_that(ok boolean, what text) returns void language plpgsql as $$
begin
    if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if;
end;
$$;

select pg_temp.report(-1, 2), pg_temp.report(-1, 3), pg_temp.report(-1, 3), pg_temp.report(-2, 2) \g /dev/null
select pg_temp.check_that(pg_temp.hidden() = '{}', 'hidden before the third report') \g /dev/null
select pg_temp.report(-1, 4) \g /dev/null
select pg_temp.check_that(pg_temp.hidden() = '{-1}', 'the third report does not hide the comment, or hides another') \g /dev/null
select pg_temp.check_that(pg_temp.readable(2) = 2, 'another user can read a hidden comment') \g /dev/null
select pg_temp.check_that(pg_temp.readable(1) = 3, 'the author can''t read their hidden comment') \g /dev/null

-- Running the older file again must not show hidden comments.
\ir ../../supabase_match_comments.sql
select pg_temp.check_that(pg_temp.readable(2) = 2, 'supabase_match_comments.sql shows hidden comments again') \g /dev/null

-- A reporter's account is deleted, as Supabase Auth does it: with no rights on these tables.
create role moderation_auth_admin nologin;
grant usage on schema auth to moderation_auth_admin;
grant select, delete on auth.users to moderation_auth_admin;
set local role moderation_auth_admin;
delete from auth.users where id = 'd0000000-0000-0000-0000-000000000002';
reset role;
select pg_temp.check_that(pg_temp.hidden() = '{-1}', 'a deleted reporter shows the comment again') \g /dev/null

-- "Keep and clear reports": visible, and it takes three new reports to hide it again.
delete from public.comment_reports where comment_id = -1;
select pg_temp.check_that(pg_temp.hidden() = '{}' and pg_temp.readable(3) = 3, 'clearing the reports does not show the comment') \g /dev/null
select pg_temp.report(-1, 3) \g /dev/null
select pg_temp.check_that(pg_temp.hidden() = '{}', 'one report after clearing hides the comment') \g /dev/null

-- Comments that had three reports before the migration are hidden by it; running it again keeps the time.
alter table public.comment_reports disable trigger comment_reports_hide;
select pg_temp.report(-3, 3), pg_temp.report(-3, 4), pg_temp.report(-3, 5) \g /dev/null
alter table public.comment_reports enable trigger comment_reports_hide;
\ir ../../supabase_comment_moderation.sql
select pg_temp.check_that(pg_temp.hidden() = '{-3}', 'already reported comments are not hidden by the migration') \g /dev/null
update public.match_comments set hidden_at = '2026-01-01' where id = -3;
\ir ../../supabase_comment_moderation.sql
select pg_temp.check_that((select hidden_at = '2026-01-01' from public.match_comments where id = -3), 'running it again changes hidden_at') \g /dev/null

rollback;
