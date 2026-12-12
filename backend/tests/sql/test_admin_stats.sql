-- FIFA-IQ: admin dashboard functions (supabase_admin_stats.sql) on real rows. Rolled back.

begin;

do $$
declare
    fan uuid := gen_random_uuid();
    s jsonb;
    c jsonb;
    r record;
    home_id bigint;
    away_id bigint;
begin
    insert into auth.users (id, email) values (fan, 'stats@example.invalid');
    insert into public.teams (name) values ('Stats Home FC') returning id into home_id;
    insert into public.teams (name) values ('Stats Away FC') returning id into away_id;
    -- 1,500 predictions (more than one API page), 1,200 of them in the last week, one match each.
    with m as (
        insert into public.matches (home_team_id, away_team_id) select home_id, away_id from generate_series(1, 1500)
        returning id
    )
    insert into public.predictions (match_id, user_id, win_prob_home, draw_prob, win_prob_away, created_at)
    select id, fan, 0.5, 0.3, 0.2, now() - case when row_number() over (order by id) <= 1200 then interval '1 hour' else interval '10 days' end
    from m;

    s := public.admin_prediction_summary(14);
    if (s->>'total')::int < 1500 or (s->>'last_7d')::int < 1200 or jsonb_array_length(s->'daily') <> 14 then
        raise exception 'TEST FAILED: summary %', s using errcode = 'TF001';
    end if;
    if (s->'daily'->13->>'date') <> (now() at time zone 'utc')::date::text or (s->'daily'->13->>'count')::int < 1200 then
        raise exception 'TEST FAILED: daily series ends today: %', s->'daily'->13 using errcode = 'TF001';
    end if;

    c := public.admin_prediction_counts_by_user();
    if (c->>fan::text)::int <> 1500 then
        raise exception 'TEST FAILED: counts by user %', c->>fan::text using errcode = 'TF001';
    end if;

    insert into public.api_request_logs (provider, endpoint, status_code, ok, latency_ms, created_at)
    values ('stats-test', 'a', 200, true, 100, now()), ('stats-test', 'b', 200, true, 300, now()),
           ('stats-test', 'c', 429, false, 5, now()), ('stats-test', 'd', 500, false, 50, now() - interval '2 days');
    select * into r from public.admin_api_usage(now() - interval '24 hours') where provider = 'stats-test';
    if (r.requests, r.errors, r.rate_limited, r.avg_latency_ms) <> (3::bigint, 1::bigint, 1::bigint, 200) then
        raise exception 'TEST FAILED: api usage %', r using errcode = 'TF001';
    end if;

    raise notice 'Admin stats tests passed.';
end;
$$;

rollback;
