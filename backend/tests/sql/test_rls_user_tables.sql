-- FIFA-IQ: row-level security on the per-user tables a signed-in browser can reach:
-- notifications, follows, predictions and notification_prefs (supabase_schema.sql,
-- supabase_follows.sql, supabase_notifications.sql, supabase_security_policies.sql).
-- User A must never read, change or delete user B's rows, and may write only what the policies allow.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

-- Rows for both users, written as the backend would (no role switch: RLS doesn't apply here).
insert into auth.users (id, email) values
    ('a0000000-0000-0000-0000-0000000000c1', 'rls-a@example.invalid'),
    ('b0000000-0000-0000-0000-0000000000c2', 'rls-b@example.invalid');
insert into public.notifications (user_id, kind, title, dedupe_key) values
    ('a0000000-0000-0000-0000-0000000000c1', 'system', 'For A', 'rls-a'),
    ('b0000000-0000-0000-0000-0000000000c2', 'system', 'For B', 'rls-b');
insert into public.follows (user_id, entity_type, entity_id, name) values
    ('a0000000-0000-0000-0000-0000000000c1', 'club', 81, 'A club'),
    ('b0000000-0000-0000-0000-0000000000c2', 'club', 86, 'B club');
insert into public.notification_prefs (user_id, prefs) values
    ('b0000000-0000-0000-0000-0000000000c2', '{"results": true}');
insert into public.matches (id, home_team_id, away_team_id)
    select 990001, t[1], t[2] from (select array_agg(id order by id) as t from public.teams) teams;
insert into public.predictions (match_id, user_id, win_prob_home, draw_prob, win_prob_away) values
    (990001, 'a0000000-0000-0000-0000-0000000000c1', 0.5, 0.3, 0.2),
    (990001, 'b0000000-0000-0000-0000-0000000000c2', 0.2, 0.3, 0.5);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000c1', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $$
declare
    b constant uuid := 'b0000000-0000-0000-0000-0000000000c2';
    a constant uuid := 'a0000000-0000-0000-0000-0000000000c1';
    n integer;
    refused boolean;
begin
    -- Reading: only your own rows, in every table.
    if (select count(*) from public.notifications) <> 1 or exists (select 1 from public.notifications where user_id = b) then
        raise exception 'TEST FAILED: a user can read another user''s notifications' using errcode = 'TF001';
    end if;
    if (select count(*) from public.follows) <> 1 or exists (select 1 from public.follows where user_id = b) then
        raise exception 'TEST FAILED: a user can read another user''s follows' using errcode = 'TF001';
    end if;
    if (select count(*) from public.predictions) <> 1 or exists (select 1 from public.predictions where user_id = b) then
        raise exception 'TEST FAILED: a user can read another user''s predictions' using errcode = 'TF001';
    end if;
    if exists (select 1 from public.notification_prefs where user_id = b) then
        raise exception 'TEST FAILED: a user can read another user''s notification settings' using errcode = 'TF001';
    end if;

    -- notifications: mark your own as read (read_at only); nothing else, and nobody else's.
    update public.notifications set read_at = now() where user_id = a;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'TEST FAILED: a user can''t mark their own notification read' using errcode = 'TF001'; end if;
    update public.notifications set read_at = now() where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user marked another user''s notification read' using errcode = 'TF001'; end if;
    refused := false;
    begin update public.notifications set title = 'changed' where user_id = a;
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user changed a notification''s text' using errcode = 'TF001'; end if;
    refused := false;
    begin insert into public.notifications (user_id, kind, title, dedupe_key) values (a, 'system', 'Fake', 'rls-fake');
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user created a notification' using errcode = 'TF001'; end if;
    delete from public.notifications where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user deleted another user''s notification' using errcode = 'TF001'; end if;

    -- follows: no browser inserts (the backend enforces the follow limit); delete only your own.
    refused := false;
    begin insert into public.follows (user_id, entity_type, entity_id, name) values (a, 'club', 57, 'Extra');
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user inserted a follow from the browser' using errcode = 'TF001'; end if;
    update public.follows set name = 'changed' where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user changed another user''s follow' using errcode = 'TF001'; end if;
    delete from public.follows where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user deleted another user''s follow' using errcode = 'TF001'; end if;
    delete from public.follows where user_id = a;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'TEST FAILED: a user can''t unfollow' using errcode = 'TF001'; end if;

    -- predictions: no browser inserts or updates (the server computes them); delete only your own.
    refused := false;
    begin insert into public.predictions (match_id, user_id, win_prob_home, draw_prob, win_prob_away) values (990001, a, 1, 0, 0);
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user inserted a prediction from the browser' using errcode = 'TF001'; end if;
    update public.predictions set win_prob_home = 0.9, draw_prob = 0.05, win_prob_away = 0.05 where user_id = a;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user changed their prediction''s probabilities' using errcode = 'TF001'; end if;
    delete from public.predictions where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user deleted another user''s prediction' using errcode = 'TF001'; end if;
    delete from public.predictions where user_id = a;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'TEST FAILED: a user can''t delete their own prediction' using errcode = 'TF001'; end if;

    -- notification_prefs: your own row only.
    insert into public.notification_prefs (user_id, prefs) values (a, '{"results": false}');
    update public.notification_prefs set prefs = '{"results": true}' where user_id = a;
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'TEST FAILED: a user can''t change their own notification settings' using errcode = 'TF001'; end if;
    update public.notification_prefs set prefs = '{}' where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user changed another user''s notification settings' using errcode = 'TF001'; end if;
    refused := false;
    begin insert into public.notification_prefs (user_id, prefs) values (b, '{}');
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user wrote another user''s notification settings' using errcode = 'TF001'; end if;
    delete from public.notification_prefs where user_id = b;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: a user deleted another user''s notification settings' using errcode = 'TF001'; end if;

    raise notice 'RLS tests on per-user tables passed.';
end;
$$;

-- Signed out (anon): nothing at all.
reset role;
set local role anon;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
do $$
begin
    if (select count(*) from public.notifications) + (select count(*) from public.follows)
       + (select count(*) from public.predictions) + (select count(*) from public.notification_prefs) <> 0 then
        raise exception 'TEST FAILED: a signed-out visitor can read per-user rows' using errcode = 'TF001';
    end if;
end;
$$;

rollback;
