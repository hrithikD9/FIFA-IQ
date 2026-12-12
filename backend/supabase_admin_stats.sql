-- FIFA-IQ: admin dashboard counts computed in the database
-- Run in the Supabase SQL editor after supabase_security_policies.sql. Safe to re-run.
--
-- The Supabase API returns at most 1,000 rows per request, so counting rows in
-- the backend stops at 1,000. These functions count with GROUP BY instead and
-- return small results. Only the backend (service role) may call them.

-- Prediction KPIs and a zero-filled daily series (UTC days, oldest first).
create or replace function public.admin_prediction_summary(trend_days integer default 14)
returns jsonb
language sql
stable
set search_path = public
as $$
    with days as (
        select (now() at time zone 'utc')::date - (trend_days - 1 - i) as day
        from generate_series(0, trend_days - 1) as i
    ),
    counts as (
        select (p.created_at at time zone 'utc')::date as day, count(*) as n
        from public.predictions p
        where p.created_at >= ((now() at time zone 'utc')::date - (trend_days - 1))::timestamp at time zone 'utc'
        group by 1
    )
    select jsonb_build_object(
        'total', (select count(*) from public.predictions),
        'last_7d', (select count(*) from public.predictions p where p.created_at >= now() - interval '7 days'),
        'predictors_7d', (
            select count(distinct p.user_id) from public.predictions p where p.created_at >= now() - interval '7 days'
        ),
        'daily', (
            select coalesce(
                jsonb_agg(jsonb_build_object('date', days.day, 'count', coalesce(counts.n, 0)) order by days.day),
                '[]'::jsonb
            )
            from days left join counts using (day)
        )
    );
$$;

-- Saved predictions per user: {"<user id>": count, ...}
create or replace function public.admin_prediction_counts_by_user()
returns jsonb
language sql
stable
set search_path = public
as $$
    select coalesce(jsonb_object_agg(t.user_id::text, t.n), '{}'::jsonb)
    from (
        select p.user_id, count(*) as n
        from public.predictions p
        where p.user_id is not null
        group by p.user_id
    ) t;
$$;

-- External API health per provider since a given time.
-- Average latency leaves out 429 responses (rejected before any real work).
create or replace function public.admin_api_usage(since timestamptz)
returns table (
    provider text,
    requests bigint,
    errors bigint,
    rate_limited bigint,
    avg_latency_ms integer,
    last_request_at timestamptz,
    last_error_at timestamptz
)
language sql
stable
set search_path = public
as $$
    select
        l.provider,
        count(*),
        count(*) filter (where not l.ok),
        count(*) filter (where l.status_code = 429),
        floor(avg(l.latency_ms) filter (where l.status_code is distinct from 429))::integer,
        max(l.created_at),
        max(l.created_at) filter (where not l.ok)
    from public.api_request_logs l
    where l.created_at >= since
    group by l.provider
    order by l.provider;
$$;

-- Supabase grants execute on new functions to anon and authenticated by default.
revoke execute on function public.admin_prediction_summary(integer) from public, anon, authenticated;
revoke execute on function public.admin_prediction_counts_by_user() from public, anon, authenticated;
revoke execute on function public.admin_api_usage(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_prediction_summary(integer) to service_role;
grant execute on function public.admin_prediction_counts_by_user() to service_role;
grant execute on function public.admin_api_usage(timestamptz) to service_role;
