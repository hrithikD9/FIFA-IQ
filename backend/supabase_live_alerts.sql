-- FIFA-IQ: goals, countdowns and "Notify me" matches from the server
-- Run in the Supabase SQL editor after supabase_community_match_rooms.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it. The backend from before works with it as well, and the new one also starts without it,
-- only without these alerts. Whether they are on (/admin), the last known scores and the new notification switches need no SQL: they are
-- in notifier_state and notification_prefs.

-- 1. "Notify me" matches ------------------------------------------------------------------------------------
-- The backend fills in everything about the match from the football data. `match_id`: its football-data.org id.
create table if not exists public.match_watches (
    user_id uuid not null references auth.users (id) on delete cascade,
    match_id bigint not null,
    kickoff timestamptz not null,
    home text not null,
    away text not null,
    competition text,
    created_at timestamptz not null default now(),
    primary key (user_id, match_id)
);
create index if not exists idx_match_watches_match on public.match_watches (match_id);

-- Puts a match on someone's list. False if the list is full: 20 matches. One at a time per person, so that two pages can't both add the 20th.
create or replace function public.match_watch_add(viewer uuid, match bigint, starts timestamptz, home_name text, away_name text, competition_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('match_watch_add:' || viewer, 0));
    if (select count(*) from public.match_watches w where w.user_id = viewer and w.match_id <> match) >= 20 then
        return false;
    end if;
    insert into public.match_watches (user_id, match_id, kickoff, home, away, competition)
    values (viewer, match, starts, home_name, away_name, competition_name)
    on conflict (user_id, match_id) do update
        set kickoff = excluded.kickoff, home = excluded.home, away = excluded.away, competition = excluded.competition;
    return true;
end;
$$;

-- Follows moved kick-offs. `matches`: [{match_id, kickoff, home, away, competition}]. Returns how many rows changed.
create or replace function public.match_watches_follow(matches jsonb)
returns bigint
language sql
security definer
set search_path = ''
as $$
    with changed as (
        update public.match_watches w set kickoff = m.kickoff, home = m.home, away = m.away, competition = m.competition
        from jsonb_to_recordset(matches) as m (match_id bigint, kickoff timestamptz, home text, away text, competition text)
        where w.match_id = m.match_id and m.kickoff is not null and m.home is not null and m.away is not null
          and (w.kickoff, w.home, w.away, w.competition) is distinct from (m.kickoff, m.home, m.away, m.competition)
        returning 1
    )
    select count(*) from changed;
$$;

-- 2. Who gets an alert about a match ---------------------------------------------------------------------------
-- Writes the notifications for goals, kick-offs, results and countdowns: each to the people it concerns, once per person and `key`.
--
--   goal, match_reminder (the kick-off), result    whose favourite club or national team plays, who follows one of the teams or a player
--                                                  of these clubs, and who chose "Notify me" for the match
--   countdown                                      whose favourite club plays, and who chose "Notify me"
--
-- Not to people who switched that kind off. A kick-off or result they chose "Notify me" for comes anyway, as before.
-- `alerts`: [{kind, key, title, body, link, image, data, match_id, home, away, home_image, away_image, international}]. `home` and `away` are
-- team ids. Without `image` people see the logo of their team. Returns for each key how many notifications were written now.
create or replace function public.match_alerts_send(alerts jsonb)
returns table (key text, sent bigint)
language sql
security definer
set search_path = ''
as $$
    with alert as (
        select a.*, array[a.home::text, a.away::text] as teams, coalesce(a.international, false) as national
        from jsonb_to_recordset(alerts) as a (kind text, key text, title text, body text, link text, image text, data jsonb,
            match_id bigint, home bigint, away bigint, home_image text, away_image text, international boolean)
    ), person as (
        -- Favourites are in the account's metadata, where people can put anything: only a plain number counts.
        select a.key, u.id as user_id, u.team, 1 as rank, false as asked
        from alert a
        join lateral (
            select x.id, (x.raw_user_meta_data #> case when a.national then '{favorites,national_team,id}'::text[] else '{favorites,club,id}'::text[] end)::text as team
            from auth.users x
        ) u on u.team = any (a.teams)
        where a.kind <> 'countdown' or not a.national
        union all
        select a.key, f.user_id, f.entity_id::text, 2, false
        from alert a
        join public.follows f on f.entity_type = case when a.national then 'national_team' else 'club' end and f.entity_id in (a.home, a.away)
        where a.kind <> 'countdown'
        union all
        select a.key, f.user_id, f.meta ->> 'team_id', 3, false
        from alert a
        join public.follows f on f.entity_type = 'player' and f.meta ->> 'team_id' = any (a.teams)
        where a.kind <> 'countdown' and not a.national
        union all
        select a.key, w.user_id, null, 4, true
        from alert a join public.match_watches w on w.match_id = a.match_id
    ), recipient as (
        select p.key, p.user_id, (array_agg(p.team order by p.rank, p.team))[1] as team, bool_or(p.asked) as asked
        from person p group by p.key, p.user_id
    ), written as (
        insert into public.notifications (user_id, kind, title, body, link, image, data, dedupe_key)
        select r.user_id, a.kind, a.title, a.body, a.link,
               coalesce(a.image, case r.team when a.home::text then a.home_image when a.away::text then a.away_image end),
               coalesce(a.data, '{}'), a.key
        from recipient r
        join alert a on a.key = r.key
        left join public.notification_prefs s on s.user_id = r.user_id
        where (r.asked and a.kind in ('match_reminder', 'result')) or s.prefs ->> a.kind is distinct from 'false'
        on conflict (user_id, dedupe_key) do nothing
        returning dedupe_key
    )
    select a.key, (select count(*) from written w where w.dedupe_key = a.key) from alert a;
$$;
-- "Who follows a player of this club?"
create index if not exists idx_follows_player_team on public.follows ((meta ->> 'team_id')) where entity_type = 'player';

-- 3. When a match is over --------------------------------------------------------------------------------------
-- The bell keeps one line for it, the result: its goals, countdowns and reminders go. They are only marked, as if the person had deleted
-- them, so that none is ever sent again; the clean-up removes the rows 60 days after they were sent. And nobody waits for the match any more.
-- Call it after the result has been sent. Returns how many lines went.
create or replace function public.match_alerts_over(match_ids bigint[])
returns bigint
language sql
security definer
set search_path = ''
as $$
    with dropped as (
        delete from public.match_watches w where w.match_id = any (match_ids)
    ), gone as (
        update public.notifications n set dismissed_at = now(), read_at = coalesce(n.read_at, now())
        where n.link in (select '/results/' || m from unnest(match_ids) m) and n.kind in ('goal', 'countdown', 'match_reminder') and n.dismissed_at is null
        returning 1
    )
    select count(*) from gone;
$$;
create index if not exists idx_notifications_match_open on public.notifications (link)
    where kind in ('goal', 'countdown', 'match_reminder') and dismissed_at is null;

-- 4. Only the backend ------------------------------------------------------------------------------------------
alter table public.match_watches enable row level security; -- no policies
revoke all on public.match_watches from anon, authenticated;
grant select, insert, update, delete on public.match_watches to service_role;
revoke execute on function public.match_watch_add(uuid, bigint, timestamptz, text, text, text), public.match_watches_follow(jsonb),
    public.match_alerts_send(jsonb), public.match_alerts_over(bigint[]) from public, anon, authenticated;
grant execute on function public.match_watch_add(uuid, bigint, timestamptz, text, text, text), public.match_watches_follow(jsonb),
    public.match_alerts_send(jsonb), public.match_alerts_over(bigint[]) to service_role;
notify pgrst, 'reload schema'; -- the API knows the new functions at once

-- 5. The check: shown when the file has run. Every row should say OK. --------------------------------------------
select case when ok then 'OK' else 'WRONG' end as result, what
from (values
    ((select count(*) = 7 from information_schema.columns where table_schema = 'public' and table_name = 'match_watches'
        and column_name in ('user_id', 'match_id', 'kickoff', 'home', 'away', 'competition', 'created_at')), 'the list of "Notify me" matches is there'),
    ((select count(*) = 1 from pg_constraint where conrelid = to_regclass('public.match_watches') and contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype = 'c'),
        'deleting an account deletes its list'),
    ((select relrowsecurity from pg_class where oid = to_regclass('public.match_watches'))
        and not has_table_privilege('anon', 'public.match_watches', 'select, insert, update, delete')
        and not has_table_privilege('authenticated', 'public.match_watches', 'select, insert, update, delete')
        and has_table_privilege('service_role', 'public.match_watches', 'select') and has_table_privilege('service_role', 'public.match_watches', 'delete'),
        'only the backend reads and writes it'),
    ((select count(*) = 4 and bool_and(prosecdef and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('match_watch_add', 'match_watches_follow', 'match_alerts_send', 'match_alerts_over')), 'the functions (4) are for the backend only'),
    ((select count(*) = 3 from pg_index where indexrelid in (to_regclass('public.idx_match_watches_match'), to_regclass('public.idx_follows_player_team'),
        to_regclass('public.idx_notifications_match_open')) and indisvalid), 'the indexes (3) are there'),
    ((select count(*) = 1 from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_unique' and contype = 'u'),
        'nobody gets the same alert twice'),
    ((select count(*) = 1 from information_schema.columns where table_schema = 'public' and table_name = 'notifications' and column_name = 'dismissed_at'),
        'a line can go from the bell')
) checks (ok, what);
