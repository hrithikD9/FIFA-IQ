-- FIFA-IQ: league_leaderboard and league_head_to_head on real rows.
-- Runs in CI after supabase_league_fairness.sql (also in the Supabase SQL editor). Rolled back.

begin;

do $$
declare
    fan uuid := gen_random_uuid();
    other uuid := gen_random_uuid();
    season timestamptz := now() - interval '30 days';
    r record;
begin
    insert into auth.users (id, email) values (fan, 'fan@example.invalid'), (other, 'other@example.invalid');
    -- Picks are inserted before kick-off, then the matches "kick off" and are graded.
    insert into public.league_picks (user_id, external_match_id, kickoff, home_team, away_team, pick)
    values (fan, -11, now() + interval '1 hour', 'A', 'B', 'home'), (fan, -12, now() + interval '1 hour', 'C', 'D', 'draw'),
           (other, -11, now() + interval '1 hour', 'A', 'B', 'away');
    insert into public.league_model_picks (external_match_id, kickoff, home_team, away_team, model, win_prob_home, draw_prob,
                                           win_prob_away, pick, home_goals, away_goals, explanation)
    values (-11, now() + interval '1 hour', 'A', 'B', 'club-elo-1', 0.5, 0.3, 0.2, 'home', 1, 0, 't'),
           (-12, now() + interval '1 hour', 'C', 'D', 'club-elo-1', 0.5, 0.3, 0.2, 'home', 2, 0, 't'),
           (-13, now() + interval '1 hour', 'E', 'F', 'club-elo-1', 0.5, 0.3, 0.2, 'home', 1, 0, 't');
    update public.league_picks set kickoff = now() - interval '2 days';
    update public.league_model_picks set kickoff = now() - interval '2 days';
    update public.league_picks set graded_at = now(), points = case when user_id = fan and external_match_id = -11 then 3
                                                                      when user_id = fan then 1 else 0 end;
    update public.league_model_picks set graded_at = now(), points = case external_match_id when -11 then 1 when -12 then 0 else 3 end;

    select * into r from public.league_leaderboard(season, now() - interval '7 days') where user_id = fan;
    if (r.points, r.exact, r.correct, r.graded, r.picks, r.round_points) <> (4::bigint, 1::bigint, 2::bigint, 2::bigint, 2::bigint, 4::bigint) then
        raise exception 'TEST FAILED: fan totals %', r using errcode = 'TF001';
    end if;
    select * into r from public.league_leaderboard(season, now() - interval '7 days') where is_model;
    if (r.points, r.picks) <> (4::bigint, 3::bigint) then
        raise exception 'TEST FAILED: model totals %', r using errcode = 'TF001';
    end if;

    -- Head to head: only the fan's two matches count (the model's 3 points on -13 do not).
    select * into r from public.league_head_to_head(fan, season);
    if (r.matches, r.user_points, r.model_points) <> (2::bigint, 4::bigint, 1::bigint) then
        raise exception 'TEST FAILED: head to head %', r using errcode = 'TF001';
    end if;

    raise notice 'League standings tests passed.';
end;
$$;

rollback;
