-- FIFA-IQ: the demo-only seed functions (backend/demo/supabase_demo_seed.sql). Rolled back.
-- CI applies the demo seed file to its throwaway database only for this test.

begin;

do $$
declare
    demo_user uuid := gen_random_uuid();
    real_user uuid := gen_random_uuid();
    refused boolean;
    played timestamptz := now() - interval '3 days';
    base jsonb;
begin
    insert into auth.users (id, email, raw_app_meta_data) values
        (demo_user, 'demo-fan-1@demo.fifa-iq.invalid', '{"demo": true}'),
        (real_user, 'real@example.invalid', '{}');
    base := jsonb_build_object('external_match_id', -21, 'kickoff', played, 'home_team', 'A', 'away_team', 'B', 'pick', 'home',
                               'points', 1, 'result_home', 1, 'result_away', 0, 'graded_at', played + interval '2 hours');

    -- A pick made before kick-off is seeded, graded, for a demo user.
    perform public.demo_seed_league_pick(base || jsonb_build_object('user_id', demo_user, 'created_at', played - interval '1 day'));
    if (select points from public.league_picks where user_id = demo_user and external_match_id = -21) <> 1 then
        raise exception 'TEST FAILED: demo pick not seeded' using errcode = 'TF001';
    end if;

    -- Not for real users, and never after kick-off.
    refused := false;
    begin
        perform public.demo_seed_league_pick(base || jsonb_build_object('user_id', real_user, 'created_at', played - interval '1 day'));
    exception when raise_exception then refused := sqlerrm like '%not a demo user%';
    end;
    if not refused then raise exception 'TEST FAILED: seeded a pick for a real user' using errcode = 'TF001'; end if;
    refused := false;
    begin
        perform public.demo_seed_league_pick(base || jsonb_build_object('user_id', demo_user, 'external_match_id', -22, 'created_at', played + interval '1 minute'));
    exception when raise_exception then refused := sqlerrm like '%after kick-off%';
    end;
    if not refused then raise exception 'TEST FAILED: seeded a pick made after kick-off' using errcode = 'TF001'; end if;

    -- The lock trigger is back on afterwards: a normal late insert is still refused.
    refused := false;
    begin
        insert into public.league_picks (user_id, external_match_id, kickoff, home_team, away_team, pick)
        values (demo_user, -23, played, 'A', 'B', 'home');
    exception when raise_exception then refused := sqlerrm like 'league pick locked%';
    end;
    if not refused then raise exception 'TEST FAILED: the lock trigger stayed off' using errcode = 'TF001'; end if;

    -- Model picks: seeded once, never replacing a real one, and removed by the clean-up.
    perform public.demo_seed_model_pick(jsonb_build_object(
        'external_match_id', -21, 'kickoff', played, 'created_at', played - interval '1 day', 'home_team', 'A', 'away_team', 'B',
        'model', 'club-elo-1', 'win_prob_home', 0.5, 'draw_prob', 0.3, 'win_prob_away', 0.2, 'pick', 'home', 'home_goals', 1,
        'away_goals', 0, 'explanation', 'seed', 'points', 3, 'result_home', 1, 'result_away', 0, 'graded_at', played + interval '2 hours'));
    insert into public.league_model_picks (external_match_id, kickoff, home_team, away_team, model, win_prob_home, draw_prob,
                                           win_prob_away, pick, home_goals, away_goals, explanation)
    values (-24, now() + interval '1 day', 'C', 'D', 'club-elo-1', 0.5, 0.3, 0.2, 'home', 1, 0, 'real');
    if public.demo_clean_league() <> 1 or not exists (select 1 from public.league_model_picks where external_match_id = -24) then
        raise exception 'TEST FAILED: clean-up removed the wrong model picks' using errcode = 'TF001';
    end if;

    raise notice 'Demo seed tests passed.';
end;
$$;

rollback;
