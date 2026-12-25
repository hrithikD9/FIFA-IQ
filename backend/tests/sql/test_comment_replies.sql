-- FIFA-IQ: replies to match comments (supabase_comment_replies.sql).
-- One level only and within one match; reply_count counts hidden replies too; deleting a comment
-- deletes its replies; likes, reports, hiding and access work on a reply as on a comment.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails with "TEST FAILED".

begin;

create function pg_temp.fan(n int) returns uuid language sql as $$
    select ('e0000000-0000-0000-0000-00000000000' || n)::uuid
$$;
create function pg_temp.add(id bigint, author int, parent bigint, answers bigint default null, match bigint default -30)
returns void language sql as $$
    insert into public.match_comments (id, external_match_id, user_id, body, author_name, parent_id, reply_to_id)
        values (id, match, pg_temp.fan(author), 'Hi', 'Fan ' || author, parent, answers)
$$;
/** Three people report a comment, which hides it. */
create function pg_temp.report(comment bigint) returns void language sql as $$
    insert into public.comment_reports (comment_id, reporter_id) select comment, pg_temp.fan(n) from generate_series(3, 5) n
$$;
create function pg_temp.replies(comment bigint) returns int language sql as $$
    select reply_count from public.match_comments where id = comment
$$;
/** The error code of a statement, or "none". */
create function pg_temp.error_of(statement text) returns text language plpgsql as $$
begin
    execute statement;
    return 'none';
exception when others then return sqlstate;
end;
$$;
/** How many comments and replies on the match this signed-in user can read through the API. */
create function pg_temp.readable(reader int) returns bigint language plpgsql as $$
declare n bigint;
begin
    perform set_config('request.jwt.claim.sub', pg_temp.fan(reader)::text, true);
    perform set_config('request.method', 'GET', true); -- as the API does (supabase_comment_privacy.sql)
    set local role authenticated;
    select count(*) into n from public.match_comments where external_match_id = -30;
    reset role;
    return n;
end;
$$;
create function pg_temp.check_that(ok boolean, what text) returns void language plpgsql as $$
begin
    if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if;
end;
$$;

insert into auth.users (id) select pg_temp.fan(n) from generate_series(1, 5) n;

-- The backend (service role) writes: two comments and one on another match, then replies.
set local role service_role;
select pg_temp.add(-1, 1, null), pg_temp.add(-2, 2, null), pg_temp.add(-9, 1, null, null, -31) \g /dev/null
select pg_temp.add(-3, 2, -1), pg_temp.add(-4, 1, -1, -3), pg_temp.add(-5, 3, -1), pg_temp.add(-6, 3, -2) \g /dev/null
select pg_temp.check_that(pg_temp.replies(-1) = 3 and pg_temp.replies(-2) = 1 and pg_temp.replies(-3) = 0, 'wrong reply counts') \g /dev/null

select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -3)') = 'P0001', 'a reply to a reply was saved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -9)') = 'P0001', 'a reply to a comment on another match was saved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -999)') = '23503', 'a reply to a missing comment was saved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -1, -6)') = 'P0001', 'an answer to a reply in another thread was saved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -1, -1)') = 'P0001', 'reply_to_id accepts a top-level comment') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, null, -3)') = 'P0001', 'a top-level comment has a reply_to_id') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('select pg_temp.add(-20, 1, -1, -999)') = '23503', 'an answer to a missing reply was saved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('update public.match_comments set parent_id = -2 where id = -3') = 'P0001', 'a reply was moved') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('update public.match_comments set parent_id = -1 where id = -2') = 'P0001', 'a comment was made a reply') \g /dev/null
select pg_temp.check_that(pg_temp.error_of('update public.match_comments set body = ''Edited'' where id = -3') = 'none', 'a reply can''t be edited') \g /dev/null

-- Likes and reports.
select pg_temp.check_that(
    pg_temp.error_of('insert into public.comment_likes (comment_id, user_id) values (-3, pg_temp.fan(2))') = 'P0001', 'own reply liked') \g /dev/null
insert into public.comment_likes (comment_id, user_id) values (-3, pg_temp.fan(1));
select pg_temp.report(-3) \g /dev/null
select pg_temp.check_that(
    (select like_count = 1 and hidden_at is not null from public.match_comments where id = -3), 'a reply isn''t liked or hidden like a comment') \g /dev/null
select pg_temp.check_that(pg_temp.replies(-1) = 3, 'hiding a reply changes reply_count, which its author can see') \g /dev/null
reset role;
select pg_temp.check_that(pg_temp.readable(2) = 6, 'the author can''t read their hidden reply') \g /dev/null
select pg_temp.check_that(pg_temp.readable(3) = 5, 'another user can read a hidden reply') \g /dev/null
delete from public.comment_reports where comment_id = -3;
select pg_temp.check_that(pg_temp.replies(-1) = 3, 'showing a reply again changes reply_count') \g /dev/null

-- Running the files again changes nothing.
select pg_temp.report(-3) \g /dev/null
create temp table constraints_before as select conname from pg_constraint where conrelid = 'public.match_comments'::regclass;
\ir ../../supabase_match_comments.sql
\ir ../../supabase_comment_moderation.sql
\ir ../../supabase_comment_replies.sql
select pg_temp.check_that(pg_temp.replies(-1) = 3, 'running the files again changes reply_count') \g /dev/null
select pg_temp.check_that(
    (select count(*) from pg_constraint where conrelid = 'public.match_comments'::regclass) = (select count(*) from constraints_before),
    'running the files again adds constraints') \g /dev/null

-- A deleted hidden reply is taken off the count, and an answer to it stays.
delete from public.match_comments where id = -3;
select pg_temp.check_that(pg_temp.replies(-1) = 2, 'deleting a hidden reply doesn''t change reply_count') \g /dev/null
select pg_temp.check_that(
    (select parent_id = -1 and reply_to_id is null from public.match_comments where id = -4), 'an answer to a deleted reply is wrong or gone') \g /dev/null

-- Deleting a comment deletes its replies, and no others.
delete from public.match_comments where id = -2;
select pg_temp.check_that(
    (select array_agg(id order by id desc) from public.match_comments where external_match_id = -30) = '{-1,-4,-5}', 'wrong rows after deleting a comment') \g /dev/null

-- Accounts are deleted, as Supabase Auth does it: with no rights on these tables.
create role replies_auth_admin nologin;
grant usage on schema auth to replies_auth_admin;
grant select, delete on auth.users to replies_auth_admin;
select pg_temp.add(-7, 4, -1, -4) \g /dev/null
set local role replies_auth_admin;
delete from auth.users where id = 'e0000000-0000-0000-0000-000000000003';
reset role;
select pg_temp.check_that(pg_temp.replies(-1) = 2, 'a deleted account''s reply is still counted') \g /dev/null
set local role replies_auth_admin;
delete from auth.users where id = 'e0000000-0000-0000-0000-000000000001';
reset role;
select pg_temp.check_that(
    not exists (select 1 from public.match_comments where external_match_id = -30), 'replies are left after the comment''s author was deleted') \g /dev/null

-- Browsers can't write the new columns or call the functions.
select pg_temp.add(-8, 2, null) \g /dev/null
set local role authenticated;
select pg_temp.check_that(
    pg_temp.error_of('update public.match_comments set reply_count = 5') = '42501'
    and pg_temp.error_of('update public.match_comments set parent_id = null') = '42501', 'a signed-in user can write the reply columns') \g /dev/null
reset role;
select pg_temp.check_that(not exists (
    select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['match_comments_check_reply', 'match_comments_count_replies']) f
    where has_function_privilege(r, 'public.' || f || '()', 'execute')), 'a browser role can call a trigger function') \g /dev/null

rollback;
