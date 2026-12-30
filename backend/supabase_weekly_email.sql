-- FIFA-IQ: the weekly email about someone's favourite club
-- Run in the Supabase SQL editor after supabase_push.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it. The backend from before doesn't know it, and the new one also starts without it, only without
-- this email. It is switched off at first: an admin switches it on in /admin (notifier_state, `weekly_email`: {on, since}).

create schema if not exists private;

-- 1. What each person has chosen ------------------------------------------------------------------------------
-- Whoever was asked has a row, also after "No, thanks", so nobody is asked twice. Only 'weekly' and 'monthly' get anything, and those only come
-- from a yes. `token` is for the links in the email: whoever has it can stop that person's email or turn it back on, and nothing else.
create table if not exists public.email_choices (
    user_id uuid primary key references auth.users (id) on delete cascade,
    token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
    frequency text not null default 'off' check (frequency in ('off', 'weekly', 'monthly')),
    time_zone text not null default 'UTC' check (char_length(time_zone) <= 64),
    answered_at timestamptz not null default now(),
    since timestamptz, -- when they chose this frequency: a Monday before that isn't sent any more
    consent_at timestamptz, -- when and where they said yes. Both stay after they have stopped it
    consent_place text check (consent_place in ('dashboard', 'welcome', 'settings', 'link')),
    stopped_at timestamptz,
    last_frequency text check (last_frequency in ('weekly', 'monthly')), -- before they stopped it, to turn it back on
    constraint email_choices_yes check (frequency = 'off' or (since is not null and consent_at is not null and consent_place is not null))
);

-- 2. What was sent --------------------------------------------------------------------------------------------
-- One row per person and Monday, whatever they get, so nobody gets two. A test has no Monday. 'claimed' is written before Brevo is asked; if the
-- answer never comes it turns into 'unknown', and that one isn't sent again.
create table if not exists public.email_sends (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    period date, -- the Monday
    kind text not null check (kind in ('weekly', 'monthly', 'test')),
    state text not null check (state in ('claimed', 'sent', 'no_news', 'failed', 'unknown')),
    claimed_at timestamptz not null default now(),
    club_id bigint,
    picture text, -- so that the next one of this club is another one
    place int, -- in its league at that time: "still 1st"
    constraint email_sends_once unique (user_id, period),
    constraint email_sends_period check ((kind = 'test') = (period is null))
);
create index if not exists idx_email_sends_claimed on public.email_sends (claimed_at);
create index if not exists idx_email_sends_club on public.email_sends (club_id, kind, period desc);

-- 3. Who is next ------------------------------------------------------------------------------------------------
-- Brevo takes 300 emails a day, and 60 stay free for sign-up and passwords.
create or replace function private.email_most()
returns int
language sql
immutable
set search_path = ''
as $$ select 240 $$;

create or replace function private.email_room(at timestamptz)
returns int
language sql
stable
set search_path = ''
as $$
    select greatest(0, private.email_most() - count(*)::int) from public.email_sends s
    where s.claimed_at > at - interval '24 hours' and s.state in ('claimed', 'sent', 'unknown');
$$;

-- Since when it is switched on; null while it is off.
create or replace function private.email_on_since()
returns timestamptz
language sql
stable
set search_path = ''
as $$
    select (s.value ->> 'since')::timestamptz from public.notifier_state s where s.key = 'weekly_email' and s.value ->> 'on' = 'true';
$$;

-- The clock of a time zone. One that Postgres doesn't know (any more) counts as UTC, so that it can't stop everybody's email.
create or replace function private.email_clock(zone text, at timestamptz)
returns timestamp
language plpgsql
stable
set search_path = ''
as $$
begin
    return at at time zone zone;
exception when others then
    return at at time zone 'UTC';
end;
$$;

-- The next people to write to, at most `most` and never more than still fit into 24 hours: from Monday to Friday, once it is 08:00 where they are,
-- if they have a favourite club and nothing for this Monday yet. Monthly ones only in the week of the first Monday of a month. Who had to do
-- without last time goes first: places stay free for them also while it isn't 08:00 there yet. Not the clubs in `not_clubs`, whose matches can't
-- be loaded at the moment.
create or replace function public.email_due(most int, not_clubs bigint[] default '{}', at timestamptz default now())
returns table (user_id uuid, frequency text, time_zone text, monday date, club_id bigint, league text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
    on_since timestamptz := private.email_on_since();
    room int;
begin
    -- A server that stopped in the middle: nobody knows whether that one arrived.
    update public.email_sends s set state = 'unknown' where s.state = 'claimed' and s.claimed_at < at - interval '10 minutes';
    room := private.email_room(at);
    if on_since is null or room = 0 then return; end if;
    return query
        with reader as (
            select c.user_id, c.frequency, c.time_zone, t.clock, private.email_clock(c.time_zone, c.since) as since, private.email_clock(c.time_zone, on_since)::date as switched_on,
                   date_trunc('week', t.clock + interval '2 days')::date as monday, -- at the weekend the next one
                   -- people can write anything there, and what isn't a number must not stop the others
                   case when jsonb_typeof(f.club -> 'id') = 'number' then case when (f.club ->> 'id')::numeric between 1 and 1e9 then (f.club ->> 'id')::numeric::bigint end end as club_id,
                   left(f.club ->> 'league', 60) as league
            from public.email_choices c
            join auth.users u on u.id = c.user_id and u.email <> '' and u.email_confirmed_at is not null
            cross join lateral (select private.email_clock(c.time_zone, at) as clock) t
            cross join lateral (select u.raw_user_meta_data #> '{favorites,club}' as club) f
            where c.frequency <> 'off'
        ), waiting as materialized (
            select r.*, extract(isodow from r.clock) <= 5 and r.clock::time >= '08:00' as ready,
                   r.switched_on <= b.monday and r.since <= b.monday + time '08:00'
                       and not exists (select 1 from public.email_sends s where s.user_id = r.user_id and s.period = b.monday) as without
            from reader r
            -- the one before: a week earlier, or the first Monday of the month before
            cross join lateral (select date_trunc('month', r.monday) - interval '1 month' as start) m
            cross join lateral (select case r.frequency when 'weekly' then r.monday - 7 else (m.start + make_interval(days => (8 - extract(isodow from m.start)::int) % 7))::date end as monday) b
            where (r.frequency = 'weekly' or extract(day from r.monday) <= 7)
              and r.switched_on <= r.monday and r.since <= r.monday + time '08:00'
              and r.club_id is not null and not r.club_id = any (not_clubs)
              and not exists (select 1 from public.email_sends s where s.user_id = r.user_id and s.period = r.monday)
        ), turn as (
            select w.*, row_number() over (order by w.without desc, coalesce((select max(s.period) from public.email_sends s where s.user_id = w.user_id), w.since::date), w.user_id) as place
            from waiting w where w.ready
        )
        select t.user_id, t.frequency, t.time_zone, t.monday, t.club_id, t.league from turn t
        where t.place <= room - case when t.without then 0 else (select count(*) from waiting w where w.without and not w.ready) end
        order by t.place
        limit greatest(most, 0);
end;
$$;

-- Right before Brevo is asked. Only with the answer 'ok' may it be sent, to the confirmed address of this moment. Others: 'full' (the 24 hours),
-- 'had' (another server was faster), 'gone' (stopped, switched off or no address meanwhile), 'wait' (a test less than a minute ago). A test is
-- also sent while it is switched off, and to someone who hasn't chosen anything: that gives them a row, for the links in it.
create or replace function public.email_claim(person uuid, monday date, sort text, club bigint, art text, rank int, at timestamptz default now())
returns table (answer text, id bigint, address text, token text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
    mail text := (select u.email from auth.users u where u.id = person and u.email <> '' and u.email_confirmed_at is not null);
    code text;
    claimed bigint;
begin
    perform pg_advisory_xact_lock(hashtextextended('email_claim', 0)); -- one at a time, or two servers could go over the limit
    if sort = 'test' and exists (select 1 from public.email_sends s where s.user_id = person and s.kind = 'test' and s.claimed_at > at - interval '1 minute') then
        return query select 'wait', null::bigint, null::text, null::text; return;
    end if;
    if private.email_room(at) = 0 then
        return query select 'full', null::bigint, null::text, null::text; return;
    end if;
    if sort = 'test' and mail is not null then
        insert into public.email_choices (user_id) values (person) on conflict do nothing;
    end if;
    select c.token into code from public.email_choices c
    where c.user_id = person and (sort = 'test' or (c.frequency <> 'off' and private.email_on_since() is not null));
    if mail is null or code is null then
        return query select 'gone', null::bigint, null::text, null::text; return;
    end if;
    insert into public.email_sends as s (user_id, period, kind, state, claimed_at, club_id, picture, place)
    values (person, monday, sort, 'claimed', at, club, art, rank)
    on conflict on constraint email_sends_once do nothing returning s.id into claimed;
    return query select case when claimed is null then 'had' else 'ok' end, claimed, case when claimed is not null then mail end, case when claimed is not null then code end;
end;
$$;

-- How it went: 'sent', 'failed' or 'unknown'. 'refused': Brevo surely didn't take it and doesn't want more now, so that person's turn is still to come.
create or replace function public.email_report(claim bigint, result text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if result = 'refused' then
        delete from public.email_sends s where s.id = claim and s.state = 'claimed';
    else
        update public.email_sends s set state = result where s.id = claim and s.state = 'claimed';
    end if;
end;
$$;

-- 4. Choosing ---------------------------------------------------------------------------------------------------
create or replace function private.email_set(person uuid, choice text, place text, zone text, at timestamptz)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    old public.email_choices;
    was text;
    now_ text;
begin
    select * into strict old from public.email_choices c where c.user_id = person for update;
    was := nullif(old.frequency, 'off');
    now_ := case choice when 'back' then coalesce(was, old.last_frequency, 'weekly') else choice end;
    update public.email_choices c set
        frequency = now_,
        time_zone = coalesce(zone, c.time_zone),
        since = case when now_ = old.frequency then c.since when now_ = 'off' then null else at end,
        consent_at = case when was is null and now_ <> 'off' then at else c.consent_at end,
        consent_place = case when was is null and now_ <> 'off' then place else c.consent_place end,
        stopped_at = case when now_ <> 'off' then null when was is not null then at else c.stopped_at end,
        last_frequency = coalesce(was, c.last_frequency)
    where c.user_id = person;
    return now_;
end;
$$;

-- An answer or a setting of someone who is signed in. Returns the frequency they have now. "No" to a question, also by closing it, doesn't stop
-- what they have switched on somewhere else meanwhile. `zone`: the browser's time zone, UTC if it isn't a real one.
create or replace function public.email_choose(person uuid, choice text, place text, zone text, at timestamptz default now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.email_choices (user_id, answered_at) values (person, at) on conflict do nothing;
    if choice = 'off' and place in ('dashboard', 'welcome') then
        return (select c.frequency from public.email_choices c where c.user_id = person);
    end if;
    return private.email_set(person, choice, place, coalesce((select z.name from pg_catalog.pg_timezone_names z where z.name = zone limit 1), 'UTC'), at);
end;
$$;

-- The links in the email: 'off', 'monthly' or 'back' (as before). Null for a token that nobody has.
create or replace function public.email_link(code text, choice text, at timestamptz default now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    person uuid := (select c.user_id from public.email_choices c where c.token = code);
begin
    return case when person is not null then private.email_set(person, choice, 'link', null, at) end;
end;
$$;

-- For /admin. `monday`: the last one, in UTC.
create or replace function public.email_numbers(at timestamptz default now())
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'weekly', (select count(*) from public.email_choices c where c.frequency = 'weekly'),
        'monthly', (select count(*) from public.email_choices c where c.frequency = 'monthly'),
        'unsubscribed', (select count(*) from public.email_choices c where c.frequency = 'off' and c.stopped_at > at - interval '30 days'),
        'monday', w.monday,
        'day', private.email_most() - private.email_room(at),
        'most', private.email_most()
    ) || (
        select jsonb_build_object('sent', count(*) filter (where s.state = 'sent'), 'no_news', count(*) filter (where s.state = 'no_news'),
            'failed', count(*) filter (where s.state = 'failed'), 'unknown', count(*) filter (where s.state in ('unknown', 'claimed')))
        from public.email_sends s where s.period = w.monday
    )
    from (select date_trunc('week', at at time zone 'UTC')::date as monday) w;
$$;

-- 5. The pictures -------------------------------------------------------------------------------------------------
-- Anyone can open them by their link, as an email needs. Without a policy only the backend can write or list them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('email-art', 'email-art', true, 1048576, array['image/png'])
on conflict (id) do update
set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- 6. Only the backend -----------------------------------------------------------------------------------------------
alter table public.email_choices enable row level security;
alter table public.email_sends enable row level security;
revoke all on public.email_choices, public.email_sends from anon, authenticated;
grant select, insert, update, delete on public.email_choices, public.email_sends to service_role;
revoke execute on function private.email_most(), private.email_room(timestamptz), private.email_on_since(), private.email_clock(text, timestamptz),
    private.email_set(uuid, text, text, text, timestamptz), public.email_due(int, bigint[], timestamptz),
    public.email_claim(uuid, date, text, bigint, text, int, timestamptz), public.email_report(bigint, text),
    public.email_choose(uuid, text, text, text, timestamptz), public.email_link(text, text, timestamptz), public.email_numbers(timestamptz)
    from public, anon, authenticated;
grant execute on function public.email_due(int, bigint[], timestamptz), public.email_claim(uuid, date, text, bigint, text, int, timestamptz),
    public.email_report(bigint, text), public.email_choose(uuid, text, text, text, timestamptz), public.email_link(text, text, timestamptz),
    public.email_numbers(timestamptz) to service_role;
notify pgrst, 'reload schema'; -- the API knows the new functions at once

-- 7. The check: shown when the file has run. Every row should say OK. --------------------------------------------------
select case when ok then 'OK' else 'WRONG' end as result, what
from (values
    ((select count(*) = 10 from information_schema.columns where table_schema = 'public' and table_name = 'email_choices'), 'the list of choices is there'),
    ((select count(*) = 1 from pg_constraint where conrelid = to_regclass('public.email_sends') and conname = 'email_sends_once' and contype = 'u'),
        'nobody gets two for one Monday'),
    ((select count(*) = 2 from pg_constraint where conrelid in (to_regclass('public.email_choices'), to_regclass('public.email_sends'))
        and contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype = 'c'), 'deleting an account deletes its choice and what was sent'),
    ((select count(*) = 2 and bool_and(relrowsecurity and not has_table_privilege('anon', oid, 'select, insert, update, delete')
        and not has_table_privilege('authenticated', oid, 'select, insert, update, delete') and has_table_privilege('service_role', oid, 'select'))
        from pg_class where relnamespace = 'public'::regnamespace and relname in ('email_choices', 'email_sends')), 'only the backend reads and writes the tables (2)'),
    (not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('email_choices', 'email_sends')), 'no policy opens them'),
    ((select count(*) = 6 and bool_and(prosecdef and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('email_due', 'email_claim', 'email_report', 'email_choose', 'email_link', 'email_numbers')), 'the functions (6) are for the backend only'),
    ((select count(*) = 1 from storage.buckets where id = 'email-art' and public), 'the bucket for the pictures is there'),
    (not exists (select 1 from pg_policies where schemaname = 'storage' and (coalesce(qual, '') || coalesce(with_check, '')) like '%email-art%'), 'only the backend writes into it'),
    (not exists (select 1 from pg_publication_tables where tablename in ('email_choices', 'email_sends')), 'nothing of it goes out live')
) checks (ok, what);
