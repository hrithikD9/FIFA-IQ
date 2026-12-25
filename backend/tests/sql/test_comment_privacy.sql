-- FIFA-IQ: comment privacy (supabase_comment_privacy.sql).
-- Browsers can't read whose comment it is or whether it is hidden; a hidden comment's replies are
-- hidden with it; hiding sends its author no live update; running the older files again undoes none
-- of it. Runs in CI (backend/tests/sql/run.sh). Rolled back; fails with "TEST FAILED".

begin;

create function pg_temp.fan(n int) returns uuid language sql as $$
    select ('f0000000-0000-0000-0000-00000000000' || n)::uuid
$$;
/** What a signed-in user can read on the match. `method`: set by the API, empty in Realtime. */
create function pg_temp.readable(reader int, method text) returns bigint[] language plpgsql as $$
declare ids bigint[];
begin
    perform set_config('request.jwt.claim.sub', pg_temp.fan(reader)::text, true);
    perform set_config('request.method', method, true);
    set local role authenticated;
    select coalesce(array_agg(id order by id desc), '{}') into ids from public.match_comments where external_match_id = -40;
    reset role;
    return ids;
end;
$$;
/** The error code of a statement run as this role, or "none". */
create function pg_temp.error_as(who text, statement text) returns text language plpgsql as $$
declare code text := 'none';
begin
    begin
        execute format('set local role %I', who);
        execute statement;
    exception when others then code := sqlstate;
    end;
    reset role;
    return code;
end;
$$;
create function pg_temp.check_that(ok boolean, what text) returns void language plpgsql as $$
begin
    if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if;
end;
$$;

insert into auth.users (id) select pg_temp.fan(n) from generate_series(1, 3) n;
-- -1 by fan 1 with replies by fans 2 and 3; -2 by fan 2 with a reply by fan 1.
insert into public.match_comments (id, external_match_id, user_id, body, author_name, parent_id) values
    (-1, -40, pg_temp.fan(1), 'Hi', 'Fan 1', null), (-2, -40, pg_temp.fan(2), 'Hi', 'Fan 2', null),
    (-3, -40, pg_temp.fan(2), 'Hi', 'Fan 2', -1), (-4, -40, pg_temp.fan(3), 'Hi', 'Fan 3', -1), (-5, -40, pg_temp.fan(1), 'Hi', 'Fan 1', -2);

/** Everything the file is for. Hides -1 and -5 and shows them again. */
create function pg_temp.check_all(at text) returns void language plpgsql as $$
declare
    api constant text := 'GET';
    live constant text := '';
begin
    perform pg_temp.check_that(
        (select array_agg(attname::text order by attname) from pg_attribute
         where attrelid = 'public.match_comments'::regclass and attnum > 0 and not attisdropped
           and has_column_privilege('authenticated', attrelid, attnum, 'select'))
        = '{author_avatar,author_club_id,author_name,body,created_at,edited_at,external_match_id,fan_team_id,id,like_count,parent_id,reply_count}',
        at || ': a signed-in user can read other columns than those shown');
    perform pg_temp.check_that(
        pg_temp.error_as('authenticated', 'select user_id from public.match_comments') = '42501'
        and pg_temp.error_as('authenticated', 'select 1 from public.match_comments where hidden_at is not null') = '42501'
        and pg_temp.error_as('authenticated', 'select * from public.match_comments') = '42501'
        and pg_temp.error_as('authenticated', 'select id, body from public.match_comments') = 'none',
        at || ': reading a comment''s author, or that it is hidden, isn''t refused');
    perform pg_temp.check_that(
        pg_temp.error_as('anon', 'select id from public.match_comments') = '42501'
        and pg_temp.error_as('anon', 'select private.comment_visible(-1)') = '42501', at || ': visitors can read comments');

    perform pg_temp.check_that(
        pg_temp.readable(1, live) = '{-1,-2,-3,-4,-5}' and pg_temp.readable(3, api) = '{-1,-2,-3,-4,-5}', at || ': a comment that isn''t hidden can''t be read');

    update public.match_comments set hidden_at = now() where id in (-1, -5);
    perform pg_temp.check_that(pg_temp.readable(2, api) = '{-2}', at || ': others can read a hidden comment, a reply under it, or a hidden reply');
    perform pg_temp.check_that(pg_temp.readable(2, live) = '{-2}', at || ': Realtime sends others a hidden comment, a reply under it, or a hidden reply');
    perform pg_temp.check_that(pg_temp.readable(1, api) = '{-1,-2,-3,-4,-5}', at || ': the author can tell that their comment is hidden');
    perform pg_temp.check_that(pg_temp.readable(1, live) = '{-2,-3,-4}', at || ': hiding a comment sends its author a live update');
    perform pg_temp.check_that(
        (select array_agg(reply_count order by id desc) from public.match_comments where id in (-1, -2)) = '{2,1}', at || ': hiding a reply changes reply_count');

    update public.match_comments set hidden_at = now() - interval '61 seconds' where id in (-1, -5);
    perform pg_temp.check_that(pg_temp.readable(1, live) = '{-1,-2,-3,-4,-5}', at || ': the author gets no live updates a minute after hiding');
    perform pg_temp.check_that(pg_temp.readable(2, live) = '{-2}', at || ': others can read a hidden comment after a minute');
    update public.match_comments set hidden_at = null where id in (-1, -5);
end;
$$;

select pg_temp.check_all('after the migrations') \g /dev/null

-- A database that has the older version, with counts that leave out hidden replies.
update public.match_comments set hidden_at = now() where id = -4;
update public.match_comments set reply_count = 1 where id = -1;
\ir ../../supabase_comment_privacy.sql
select pg_temp.check_that((select reply_count = 2 from public.match_comments where id = -1), 'the migration doesn''t count hidden replies') \g /dev/null
update public.match_comments set hidden_at = null where id = -4;
select pg_temp.check_all('after running it again') \g /dev/null

-- Running the older files again undoes none of it.
\ir ../../supabase_match_comments.sql
select pg_temp.check_all('after supabase_match_comments.sql') \g /dev/null
\ir ../../supabase_comment_moderation.sql
select pg_temp.check_all('after supabase_comment_moderation.sql') \g /dev/null
\ir ../../supabase_comment_replies.sql
select pg_temp.check_all('after supabase_comment_replies.sql') \g /dev/null

\ir ../../supabase_comment_club.sql
select pg_temp.check_all('after supabase_comment_club.sql') \g /dev/null

-- A live comment carries its author's club; only the backend sets it.
update public.match_comments set author_club_id = 81 where id = -2;
select set_config('request.jwt.claim.sub', pg_temp.fan(3)::text, true) \g /dev/null
set local role authenticated;
select author_club_id = 81 as ok from public.match_comments where id = -2 \gset
reset role;
select pg_temp.check_that(:'ok'::boolean, 'a signed-in user can''t read the author''s club') \g /dev/null
select pg_temp.check_that(
    pg_temp.error_as('authenticated', 'update public.match_comments set author_club_id = 57') = '42501'
    and pg_temp.error_as('anon', 'select author_club_id from public.match_comments') = '42501', 'a browser can set the club, or a visitor read it') \g /dev/null

-- The backend still reads everything.
select pg_temp.check_that(
    pg_temp.error_as('service_role', 'select user_id, hidden_at, reply_to_id from public.match_comments') = 'none', 'the backend lost access') \g /dev/null

rollback;
