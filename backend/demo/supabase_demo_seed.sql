-- FIFA-IQ: DEMO PROJECT ONLY. Never run this in the normal Supabase project.
-- Run in the demo project's SQL editor after all the normal migrations.
--
-- Seeds sample league picks on matches that have already been played, so the
-- demo can show a graded last round and a leaderboard. The kick-off lock is
-- respected rather than bypassed: every seeded pick must carry a created_at
-- from before its kick-off, and only users marked as demo users
-- (app_metadata.demo = true) can receive seeded picks. The lock trigger is
-- paused only for the single insert, inside the function, and is back on before
-- it returns. backend/scripts/demo_snapshot.py --write-demo-league calls these.

create table if not exists public.demo_seeded_model_picks (
    external_match_id bigint primary key
);
alter table public.demo_seeded_model_picks enable row level security;
revoke all on public.demo_seeded_model_picks from anon, authenticated;

create or replace function public.demo_seed_league_pick(seed jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if not exists (
        select 1 from auth.users u
        where u.id = (seed->>'user_id')::uuid and u.raw_app_meta_data->>'demo' = 'true'
    ) then
        raise exception 'demo seed: % is not a demo user', seed->>'user_id';
    end if;
    if (seed->>'created_at')::timestamptz >= (seed->>'kickoff')::timestamptz then
        raise exception 'demo seed: pick for match % made after kick-off', seed->>'external_match_id';
    end if;
    alter table public.league_picks disable trigger league_picks_lock;
    insert into public.league_picks
    select * from jsonb_populate_record(null::public.league_picks, seed || jsonb_build_object('id', nextval(pg_get_serial_sequence('public.league_picks', 'id')), 'updated_at', seed->'created_at'))
    on conflict (user_id, external_match_id) do nothing;
    alter table public.league_picks enable trigger league_picks_lock;
end;
$$;

create or replace function public.demo_seed_model_pick(seed jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if (seed->>'created_at')::timestamptz >= (seed->>'kickoff')::timestamptz then
        raise exception 'demo seed: model pick for match % made after kick-off', seed->>'external_match_id';
    end if;
    if exists (select 1 from public.league_model_picks where external_match_id = (seed->>'external_match_id')::bigint) then
        return;  -- a real pick, recorded before kick-off, is never replaced
    end if;
    alter table public.league_model_picks disable trigger league_model_picks_lock;
    insert into public.league_model_picks select * from jsonb_populate_record(null::public.league_model_picks, seed);
    alter table public.league_model_picks enable trigger league_model_picks_lock;
    insert into public.demo_seeded_model_picks values ((seed->>'external_match_id')::bigint) on conflict do nothing;
end;
$$;

-- Removes the seeded model picks. Demo users (and their picks, by cascade) are
-- deleted by the script through the Auth admin API.
create or replace function public.demo_clean_league()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    removed integer;
begin
    delete from public.league_model_picks m using public.demo_seeded_model_picks s
    where m.external_match_id = s.external_match_id;
    get diagnostics removed = row_count;
    delete from public.demo_seeded_model_picks;
    return removed;
end;
$$;

revoke execute on function public.demo_seed_league_pick(jsonb) from public, anon, authenticated;
revoke execute on function public.demo_seed_model_pick(jsonb) from public, anon, authenticated;
revoke execute on function public.demo_clean_league() from public, anon, authenticated;
grant execute on function public.demo_seed_league_pick(jsonb) to service_role;
grant execute on function public.demo_seed_model_pick(jsonb) to service_role;
grant execute on function public.demo_clean_league() to service_role;
