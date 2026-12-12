-- FIFA-IQ: the prediction league's kick-off lock, enforced by the database itself.
-- Runs in CI (backend/tests/sql/run.sh) and in the Supabase SQL editor after
-- supabase_league.sql. Everything is rolled back; it fails loudly with "TEST FAILED".

begin;

do $$
declare
    uid uuid;
    refused boolean;
begin
    select id into uid from auth.users limit 1;
    if uid is null then
        insert into auth.users (id, email) values (gen_random_uuid(), 'lock-test@example.invalid') returning id into uid;
    end if;

    -- Before kick-off: a pick can be made and changed.
    insert into public.league_picks (user_id, external_match_id, kickoff, home_team, away_team, pick)
    values (uid, -1, now() + interval '1 day', 'Home FC', 'Away FC', 'home');
    update public.league_picks set pick = 'draw', home_goals = 1, away_goals = 1 where user_id = uid and external_match_id = -1;

    -- After kick-off: a new pick is refused.
    refused := false;
    begin
        insert into public.league_picks (user_id, external_match_id, kickoff, home_team, away_team, pick)
        values (uid, -2, now() - interval '1 minute', 'Home FC', 'Away FC', 'home');
    exception when raise_exception then
        refused := sqlerrm like 'league pick locked%';
    end;
    if not refused then raise exception 'TEST FAILED: a pick was inserted after kick-off' using errcode = 'TF001'; end if;

    -- The match kicks off (kick-off time recorded in the past, pick unchanged: allowed) ...
    update public.league_picks set kickoff = now() - interval '1 minute' where user_id = uid and external_match_id = -1;

    -- ... then changing the pick is refused.
    refused := false;
    begin
        update public.league_picks set pick = 'away', home_goals = null, away_goals = null
        where user_id = uid and external_match_id = -1;
    exception when raise_exception then
        refused := sqlerrm like 'league pick locked%';
    end;
    if not refused then raise exception 'TEST FAILED: a pick was changed after kick-off' using errcode = 'TF001'; end if;

    -- Grading still updates a locked pick.
    update public.league_picks set points = 3, result_home = 1, result_away = 1, graded_at = now()
    where user_id = uid and external_match_id = -1;
    if (select points from public.league_picks where user_id = uid and external_match_id = -1) <> 3 then
        raise exception 'TEST FAILED: grading a locked pick did not save' using errcode = 'TF001';
    end if;

    -- The model's picks are locked the same way.
    refused := false;
    begin
        insert into public.league_model_picks (external_match_id, kickoff, home_team, away_team, model, win_prob_home,
                                               draw_prob, win_prob_away, pick, home_goals, away_goals, explanation)
        values (-3, now() - interval '1 minute', 'Home FC', 'Away FC', 'club-elo-1', 0.5, 0.3, 0.2, 'home', 1, 0, 'test');
    exception when raise_exception then
        refused := sqlerrm like 'league pick locked%';
    end;
    if not refused then raise exception 'TEST FAILED: a model pick was inserted after kick-off' using errcode = 'TF001'; end if;

    -- A signed-in user (browser key) can read their own picks but not write any.
    perform set_config('request.jwt.claim.sub', uid::text, true);
    perform set_config('role', 'authenticated', true);
    if (select count(*) from public.league_picks where external_match_id = -1) <> 1 then
        raise exception 'TEST FAILED: a user cannot read their own pick' using errcode = 'TF001';
    end if;
    refused := false;
    begin
        insert into public.league_picks (user_id, external_match_id, kickoff, home_team, away_team, pick)
        values (uid, -4, now() + interval '1 day', 'Home FC', 'Away FC', 'home');
    exception when insufficient_privilege then
        refused := true;
    end;
    perform set_config('role', 'none', true);
    if not refused then raise exception 'TEST FAILED: a browser user could write a pick' using errcode = 'TF001'; end if;

    raise notice 'League lock tests passed.';
end;
$$;

rollback;
