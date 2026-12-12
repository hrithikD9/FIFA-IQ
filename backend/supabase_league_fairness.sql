-- FIFA-IQ: fair head-to-head with the model in the prediction league
-- Run in the Supabase SQL editor after supabase_league.sql. Safe to re-run.
--
-- The model picks every fixture and fans pick some, so total points favour the
-- model. The leaderboard ranks by points per graded pick (in the backend); this
-- function compares a user with the model only on the matches the user picked.

create or replace function public.league_head_to_head(target_user uuid, season_start timestamptz)
returns table (matches bigint, user_points bigint, model_points bigint)
language sql
stable
set search_path = public
as $$
    select count(*), coalesce(sum(p.points), 0), coalesce(sum(m.points), 0)
    from public.league_picks p
    join public.league_model_picks m on m.external_match_id = p.external_match_id
    where p.user_id = target_user
      and p.kickoff >= season_start
      and p.graded_at is not null
      and m.graded_at is not null;
$$;

revoke execute on function public.league_head_to_head(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.league_head_to_head(uuid, timestamptz) to service_role;
