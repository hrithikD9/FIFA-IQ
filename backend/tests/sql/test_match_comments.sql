-- FIFA-IQ: match comments, likes and reports (supabase_match_comments.sql).
-- Signed-in users may read comments and write nothing; signed-out visitors get nothing;
-- the database keeps like_count and refuses duplicate likes, likes on your own comment
-- and bodies outside 1-500 characters.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

insert into auth.users (id, email) values
    ('a0000000-0000-0000-0000-0000000000d1', 'comments-a@example.invalid'),
    ('b0000000-0000-0000-0000-0000000000d2', 'comments-b@example.invalid'),
    ('c0000000-0000-0000-0000-0000000000d3', 'comments-c@example.invalid');

-- The backend (service role): writes, and the rules the database keeps itself.
set local role service_role;
do $$
declare
    a constant uuid := 'a0000000-0000-0000-0000-0000000000d1';
    b constant uuid := 'b0000000-0000-0000-0000-0000000000d2';
    c constant uuid := 'c0000000-0000-0000-0000-0000000000d3';
    bad text;
    refused boolean;
begin
    insert into public.match_comments (id, external_match_id, user_id, body, author_name, fan_team_id) values
        (-1, -10, a, 'Visca!', 'Fan A', 81),
        (-2, -10, b, 'দারুণ খেলা', 'Fan B', null),
        (-3, -10, a, repeat('ক', 500), 'Fan A', 81); -- 500 characters, more bytes

    -- Body: 1 to 500 characters, not only white space; on edits too.
    foreach bad in array array['', '   ', E' \n\t ', repeat('x', 501), repeat('ক', 501)] loop
        refused := false;
        begin insert into public.match_comments (external_match_id, user_id, body, author_name) values (-10, a, bad, 'Fan A');
        exception when check_violation then refused := true; end;
        if not refused then raise exception 'TEST FAILED: a comment of % characters was saved', char_length(bad) using errcode = 'TF001'; end if;
        refused := false;
        begin update public.match_comments set body = bad where id = -1;
        exception when check_violation then refused := true; end;
        if not refused then raise exception 'TEST FAILED: a comment was edited to % characters', char_length(bad) using errcode = 'TF001'; end if;
    end loop;

    -- Likes: counted, one per user, never on your own comment.
    insert into public.comment_likes (comment_id, user_id) values (-1, b), (-1, c), (-2, a);
    if (select array_agg(like_count order by id desc) from public.match_comments where external_match_id = -10) <> array[2, 1, 0] then
        raise exception 'TEST FAILED: like_count does not follow likes' using errcode = 'TF001';
    end if;
    refused := false;
    begin insert into public.comment_likes (comment_id, user_id) values (-1, b);
    exception when unique_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user liked a comment twice' using errcode = 'TF001'; end if;
    -- How the backend can like without an error when it is already liked.
    insert into public.comment_likes (comment_id, user_id) values (-1, b) on conflict do nothing;
    refused := false;
    begin insert into public.comment_likes (comment_id, user_id) values (-1, a);
    exception when raise_exception then refused := sqlerrm like 'own comment%'; end;
    if not refused then raise exception 'TEST FAILED: a user liked their own comment' using errcode = 'TF001'; end if;
    if (select like_count from public.match_comments where id = -1) <> 2 then
        raise exception 'TEST FAILED: a refused like was counted' using errcode = 'TF001';
    end if;
    delete from public.comment_likes where comment_id = -1 and user_id = c;
    if (select like_count from public.match_comments where id = -1) <> 1 then
        raise exception 'TEST FAILED: like_count does not follow unlikes' using errcode = 'TF001';
    end if;

    -- Reports: one per user and comment.
    insert into public.comment_reports (comment_id, reporter_id) values (-1, b), (-1, c), (-2, c);
    refused := false;
    begin insert into public.comment_reports (comment_id, reporter_id) values (-1, b);
    exception when unique_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user reported a comment twice' using errcode = 'TF001'; end if;
end;
$$;

-- Signed in as A: reads every comment; can't write, even their own rows, or see likes and reports.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000d1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
do $$
declare
    stmt text;
    refused boolean;
begin
    if (select count(*) from public.match_comments where external_match_id = -10) <> 3 then
        raise exception 'TEST FAILED: a signed-in user can''t read the comments' using errcode = 'TF001';
    end if;
    foreach stmt in array array[
        $q$insert into public.match_comments (external_match_id, user_id, body, author_name) values (-10, auth.uid(), 'Hi', 'A')$q$,
        $q$update public.match_comments set body = 'changed' where id = -1$q$,
        $q$update public.match_comments set like_count = 99 where id = -1$q$,
        $q$delete from public.match_comments where id = -1$q$,
        $q$truncate public.match_comments cascade$q$,
        $q$select * from public.comment_likes$q$,
        $q$insert into public.comment_likes (comment_id, user_id) values (-2, auth.uid())$q$,
        $q$update public.comment_likes set comment_id = -3$q$,
        $q$delete from public.comment_likes$q$,
        $q$select * from public.comment_reports$q$,
        $q$insert into public.comment_reports (comment_id, reporter_id) values (-2, auth.uid())$q$,
        $q$update public.comment_reports set comment_id = -3$q$,
        $q$delete from public.comment_reports$q$
    ] loop
        refused := false;
        begin execute stmt;
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: a signed-in user could run: %', stmt using errcode = 'TF001'; end if;
    end loop;
end;
$$;

-- Signed out (anon): nothing at all.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
do $$
declare
    stmt text;
    refused boolean;
begin
    foreach stmt in array array[
        'select * from public.match_comments',
        'select * from public.comment_likes',
        'select * from public.comment_reports',
        'delete from public.match_comments',
        $q$insert into public.match_comments (external_match_id, user_id, body, author_name)
           values (-10, 'a0000000-0000-0000-0000-0000000000d1', 'Hi', 'A')$q$
    ] loop
        refused := false;
        begin execute stmt;
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: a signed-out visitor could run: %', stmt using errcode = 'TF001'; end if;
    end loop;
end;
$$;
reset role;

-- Two policies on the three tables: signed-in users read comments, but not hidden ones
-- (supabase_comment_moderation.sql; tested in test_comment_moderation.sql).
do $$
begin
    if (select array_agg(tablename || ' ' || permissive || ' ' || cmd || ' ' || array_to_string(roles, ',') order by permissive) from pg_policies
        where schemaname = 'public' and tablename in ('match_comments', 'comment_likes', 'comment_reports'))
       is distinct from array['match_comments PERMISSIVE SELECT authenticated', 'match_comments RESTRICTIVE SELECT authenticated'] then
        raise exception 'TEST FAILED: unexpected policies on the comment tables' using errcode = 'TF001';
    end if;
    if (select count(*) from pg_class where relrowsecurity and oid in
        ('public.match_comments'::regclass, 'public.comment_likes'::regclass, 'public.comment_reports'::regclass)) <> 3 then
        raise exception 'TEST FAILED: row-level security is off on a comment table' using errcode = 'TF001';
    end if;
end;
$$;

-- Deleting a login (as Supabase Auth does, with no rights on these tables) removes the user's
-- comments, likes and reports, and their likes stop counting.
create role comments_auth_admin nologin;
grant usage on schema auth to comments_auth_admin;
grant select, delete on auth.users to comments_auth_admin;
set local role comments_auth_admin;
delete from auth.users where id = 'a0000000-0000-0000-0000-0000000000d1';
reset role;
do $$
begin
    if (select array_agg(id) from public.match_comments where external_match_id = -10) is distinct from array[-2::bigint] then
        raise exception 'TEST FAILED: a deleted user''s comments were kept' using errcode = 'TF001';
    end if;
    if (select like_count from public.match_comments where id = -2) <> 0 then
        raise exception 'TEST FAILED: a deleted user''s like still counts' using errcode = 'TF001';
    end if;
    if exists (select 1 from public.comment_likes where comment_id < 0)
       or (select count(*) from public.comment_reports where comment_id < 0) <> 1 then
        raise exception 'TEST FAILED: likes or reports on deleted comments were kept' using errcode = 'TF001';
    end if;

    -- Deleting a comment removes its likes and reports.
    insert into public.comment_likes (comment_id, user_id) values (-2, 'c0000000-0000-0000-0000-0000000000d3');
    delete from public.match_comments where id = -2;
    if exists (select 1 from public.comment_likes where comment_id = -2) or exists (select 1 from public.comment_reports where comment_id = -2) then
        raise exception 'TEST FAILED: a deleted comment''s likes or reports were kept' using errcode = 'TF001';
    end if;
end;
$$;

-- Where Supabase's Realtime publication exists, the migration adds match_comments and only
-- that table; running it twice keeps the rows and doesn't fail.
insert into public.match_comments (id, external_match_id, user_id, body, author_name)
    values (-4, -10, 'b0000000-0000-0000-0000-0000000000d2', 'Still here', 'Fan B');
create publication supabase_realtime;
\ir ../../supabase_match_comments.sql
\ir ../../supabase_match_comments.sql
do $$
begin
    if (select array_agg(tablename::text) from pg_publication_tables where pubname = 'supabase_realtime') is distinct from array['match_comments'] then
        raise exception 'TEST FAILED: Realtime should publish match_comments only' using errcode = 'TF001';
    end if;
    if not exists (select 1 from public.match_comments where id = -4) then
        raise exception 'TEST FAILED: running the migration again lost comments' using errcode = 'TF001';
    end if;
end;
$$;

rollback;
