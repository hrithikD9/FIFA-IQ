-- FIFA-IQ: notifications on phones and computers (Web Push)
-- Run in the Supabase SQL editor after supabase_live_alerts.sql. Safe to re-run, and so are the older files after it.
--
-- Run it before the backend that comes with it. The backend from before works with it as well: nobody has a device yet, so nothing waits to
-- be sent. The new one also starts without it, only without these notifications. The switch for everyone and the four numbers of "People are
-- talking" are in notifier_state (`push`: {on, people, minutes, per_day, gap}); what isn't there has the value from here.

create schema if not exists private;

-- 1. The devices --------------------------------------------------------------------------------------------
-- `endpoint` is the address of the browser's push service, and a secret: whoever has it and the keys can send to this device.
create table if not exists public.push_devices (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 2000),
    p256dh text not null check (char_length(p256dh) <= 200),
    auth text not null check (char_length(auth) <= 100),
    device text not null check (char_length(device) <= 60), -- "Chrome on Android"
    created_at timestamptz not null default now(),
    last_ok_at timestamptz -- when the push service last took a notification for it
);
create index if not exists idx_push_devices_user on public.push_devices (user_id);

-- Turns a device on for this person, and off for whoever had it before. At most 10 each: the one unused for longest goes. One at a time per
-- person. The same device again keeps its place in the list and takes the new keys. For another person it is a new row, so that an answer
-- about a notification for the one before doesn't count for it.
create or replace function public.push_device_add(viewer uuid, address text, key text, secret text, kind text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    added bigint;
begin
    perform pg_advisory_xact_lock(hashtextextended('push_device_add:' || viewer, 0));
    delete from public.push_devices d where d.endpoint = address and d.user_id <> viewer;
    insert into public.push_devices as d (user_id, endpoint, p256dh, auth, device) values (viewer, address, key, secret, kind)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device
    returning d.id into added;
    delete from public.push_devices d where d.id in (
        select o.id from public.push_devices o where o.user_id = viewer and o.id <> added
        order by coalesce(o.last_ok_at, o.created_at) desc, o.id desc offset 9
    );
    return added;
end;
$$;

-- 2. What waits to be sent ------------------------------------------------------------------------------------
-- One row per person and notification. Without a notification it is "People are talking", which is only sent to devices: `message` has its room.
create table if not exists public.push_queue (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users (id) on delete cascade,
    notification_id bigint unique references public.notifications (id) on delete cascade,
    message jsonb,
    created_at timestamptz not null default now(),
    constraint push_queue_one check (num_nonnulls(notification_id, message) = 1)
);
create index if not exists idx_push_queue_user on public.push_queue (user_id);

create or replace function private.push_on()
returns boolean
language sql
stable
set search_path = ''
as $$
    select not exists (select 1 from public.notifier_state s where s.key = 'push' and s.value ->> 'on' = 'false');
$$;

create or replace function private.push_number(name text, usual int, least_ int, most int)
returns int
language sql
stable
set search_path = ''
as $$
    select least(most, greatest(least_, coalesce((select (s.value ->> name)::int from public.notifier_state s where s.key = 'push'), usual)));
$$;

-- Every new line in the bell of someone with a device, whatever wrote it. Not one that was read or removed from the start: that is how the
-- app remembers things. A line that changes later ("and 2 others liked") isn't new on the page, so it isn't here either. If something is
-- wrong with this, the notification itself must still be saved.
create or replace function public.push_queue_new()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if private.push_on() then
        insert into public.push_queue (user_id, notification_id)
        select f.user_id, f.id from fresh f
        where f.read_at is null and f.dismissed_at is null and exists (select 1 from public.push_devices d where d.user_id = f.user_id)
        order by f.id;
    end if;
    return null;
exception when others then
    raise warning 'push_queue_new: %', sqlerrm;
    return null;
end;
$$;
drop trigger if exists push_queue_new on public.notifications;
create trigger push_queue_new after insert on public.notifications
    referencing new table as fresh for each statement execute function public.push_queue_new();

-- Takes the next ones out, with the person's devices. What is taken is gone, so two servers never send the same one, and neither does one that
-- has restarted. Goals, kick-offs and countdowns go first, and only within 10 minutes; everything else within 2 hours. What is too old, was
-- read or removed meanwhile, or has no device any more is dropped, and everything while the switch is off.
create or replace function public.push_claim(most int)
returns table (id bigint, user_id uuid, notification_id bigint, kind text, title text, body text, link text, image text, data jsonb, created_at timestamptz,
    urgent boolean, devices jsonb)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
    -- "materialized": each list is made once. Without it Postgres can make it again for every row, and then takes more than `most`.
    with dropped as materialized (
        select q.id
        from public.push_queue q left join public.notifications n on n.id = q.notification_id
        where not private.push_on() or n.read_at is not null or n.dismissed_at is not null
           or coalesce(n.created_at, q.created_at) < now() - case
               when n.kind in ('goal', 'countdown') or n.dedupe_key like 'live:%' then interval '10 minutes' else interval '2 hours' end
           or not exists (select 1 from public.push_devices d where d.user_id = q.user_id)
        for update of q skip locked
    )
    delete from public.push_queue q using dropped d where q.id = d.id;
    return query
        with next as materialized (
            select q.id
            from public.push_queue q left join public.notifications n on n.id = q.notification_id
            order by (n.kind in ('goal', 'countdown') or n.dedupe_key like 'live:%') is true desc, q.id
            limit greatest(most, 0)
            for update of q skip locked
        ), taken as (
            delete from public.push_queue q using next where q.id = next.id returning q.*
        )
        select t.id, t.user_id, t.notification_id, coalesce(n.kind, 'community_talking'), n.title, n.body, n.link, n.image, coalesce(n.data, t.message),
               coalesce(n.created_at, t.created_at), (n.kind in ('goal', 'countdown') or n.dedupe_key like 'live:%') is true,
               (select jsonb_agg(jsonb_build_object('id', d.id, 'endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth) order by d.id)
                from public.push_devices d where d.user_id = t.user_id)
        from taken t left join public.notifications n on n.id = t.notification_id
        where exists (select 1 from public.push_devices d where d.user_id = t.user_id)
        order by 11 desc, t.id;
end;
$$;

-- 3. How it went ------------------------------------------------------------------------------------------------
create table if not exists public.push_counts (
    hour timestamptz primary key,
    sent bigint not null default 0,
    failed bigint not null default 0
);

-- `good`: the device of each notification that was taken, `gone`: devices that don't exist any more, `failures`: how many weren't taken, and
-- why in `problem`, for /admin.
create or replace function public.push_report(good bigint[], gone bigint[], failures int, problem text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.push_devices d set last_ok_at = now() where d.id = any (good);
    delete from public.push_devices d where d.id = any (gone);
    if cardinality(good) + failures > 0 then
        insert into public.push_counts as c (hour, sent, failed) values (date_trunc('hour', now()), cardinality(good), failures)
        on conflict (hour) do update set sent = c.sent + excluded.sent, failed = c.failed + excluded.failed;
        delete from public.push_counts c where c.hour < now() - interval '48 hours';
    end if;
    if problem is not null then
        insert into public.notifier_state as s (key, value, updated_at) values ('push_problem', jsonb_build_object('text', problem), now())
        on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
    end if;
end;
$$;

create or replace function public.push_numbers()
returns table (people bigint, devices bigint, sent bigint, failed bigint, problem text, problem_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
    select d.people, d.devices, c.sent, c.failed, p.value ->> 'text', p.updated_at
    from (select count(distinct user_id) as people, count(*) as devices from public.push_devices) d
    cross join (select coalesce(sum(sent), 0)::bigint as sent, coalesce(sum(failed), 0)::bigint as failed from public.push_counts where hour > now() - interval '24 hours') c
    left join public.notifier_state p on p.key = 'push_problem';
$$;

-- 4. "People are talking", for devices only -------------------------------------------------------------------------
create table if not exists public.push_talks (
    user_id uuid not null references auth.users (id) on delete cascade,
    sent_at timestamptz not null default now(),
    room_id bigint not null, -- no foreign key: it still counts for the day when the room is deleted
    primary key (user_id, sent_at)
);

-- The open rooms where enough different people have written lately (15 within 30 minutes) and still can, the busiest first.
create or replace function public.push_busy_rooms()
returns table (id bigint, kind text, club_id bigint, name text)
language sql
stable
security definer
set search_path = ''
as $$
    select r.id, r.kind, r.club_id, r.name
    from public.chat_rooms r
    cross join lateral (
        select count(distinct m.user_id) as people from public.chat_messages m
        where m.room_id = r.id and m.hidden_at is null and m.created_at > now() - make_interval(mins => private.push_number('minutes', 30, 5, 120))
    ) w
    where private.push_on() and exists (select 1 from public.chat_settings s where s.talking)
      and r.state = 'open' and (r.kind <> 'match' or (r.ended_at is null and now() < r.kickoff + interval '3 hours 30 minutes')) -- after that nobody can write
      and w.people >= private.push_number('people', 15, 3, 100)
    order by w.people desc, r.id;
$$;

-- Tells the people in one of these rooms: a club's members, and in General and a match room whoever has opened it. `room_name`: as the app shows it.
-- Not who has written there lately, who has it open (or has read everything), who can't see Community, or who switched this off. For each at most
-- 7 in 24 hours, and 60 minutes between two, all rooms together. An open page says once a minute how far it has been read, so only messages
-- that are older than that show that someone isn't there. Returns how many people.
create or replace function public.push_talking(room bigint, room_name text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
    told bigint;
begin
    perform pg_advisory_xact_lock(hashtextextended('push_talking', 0)); -- two servers, or two rooms, at once
    delete from public.push_talks t where t.sent_at < now() - interval '48 hours';
    with person as (
        select u.id
        from (select b.id, b.kind from public.push_busy_rooms() b where b.id = room) r
        cross join lateral (select max(m.id) as last from public.chat_messages m
            where m.room_id = r.id and m.hidden_at is null and m.user_id is not null and m.created_at < now() - interval '75 seconds') seen
        join auth.users u on private.chat_open_to(u.raw_app_meta_data)
        join public.chat_reads d on d.room_id = r.id and d.user_id = u.id
        where d.last_read_id < seen.last
          and (r.kind <> 'club' or exists (select 1 from public.chat_members c where c.room_id = r.id and c.user_id = u.id))
          and exists (select 1 from public.push_devices p where p.user_id = u.id)
          and not exists (select 1 from public.notification_prefs p where p.user_id = u.id and p.prefs ->> 'community_talking' = 'false')
          and not exists (select 1 from public.chat_messages m where m.room_id = r.id and m.user_id = u.id
              and m.created_at > now() - make_interval(mins => private.push_number('minutes', 30, 5, 120)))
          and not exists (select 1 from public.push_talks t where t.user_id = u.id and t.sent_at > now() - make_interval(mins => private.push_number('gap', 60, 15, 720)))
          and (select count(*) from public.push_talks t where t.user_id = u.id and t.sent_at > now() - interval '24 hours') < private.push_number('per_day', 7, 1, 20)
    ), noted as (
        insert into public.push_talks (user_id, room_id) select p.id, room from person p on conflict do nothing returning user_id
    )
    insert into public.push_queue (user_id, message)
    select n.user_id, jsonb_build_object('room_id', room, 'name', room_name) from noted n;
    get diagnostics told = row_count;
    return told;
end;
$$;

-- 5. Only the backend ------------------------------------------------------------------------------------------
alter table public.push_devices enable row level security; -- no policies
alter table public.push_queue enable row level security; -- no policies
alter table public.push_counts enable row level security; -- no policies
alter table public.push_talks enable row level security; -- no policies
revoke all on public.push_devices, public.push_queue, public.push_counts, public.push_talks from anon, authenticated;
grant select, insert, update, delete on public.push_devices, public.push_queue, public.push_counts, public.push_talks to service_role;
revoke execute on function private.push_on(), private.push_number(text, int, int, int), public.push_queue_new(), public.push_device_add(uuid, text, text, text, text),
    public.push_claim(int), public.push_report(bigint[], bigint[], int, text), public.push_numbers(), public.push_busy_rooms(), public.push_talking(bigint, text)
    from public, anon, authenticated;
grant execute on function public.push_device_add(uuid, text, text, text, text), public.push_claim(int), public.push_report(bigint[], bigint[], int, text),
    public.push_numbers(), public.push_busy_rooms(), public.push_talking(bigint, text) to service_role;
notify pgrst, 'reload schema'; -- the API knows the new functions at once

-- 6. The check: shown when the file has run. Every row should say OK. --------------------------------------------
select case when ok then 'OK' else 'WRONG' end as result, what
from (values
    ((select count(*) = 8 from information_schema.columns where table_schema = 'public' and table_name = 'push_devices'
        and column_name in ('id', 'user_id', 'endpoint', 'p256dh', 'auth', 'device', 'created_at', 'last_ok_at')), 'the list of devices is there'),
    ((select count(*) = 1 from pg_constraint where conrelid = to_regclass('public.push_devices') and contype = 'u'), 'a device belongs to one account at a time'),
    ((select count(*) = 3 from pg_constraint where conrelid in (to_regclass('public.push_devices'), to_regclass('public.push_queue'), to_regclass('public.push_talks'))
        and contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype = 'c'), 'deleting an account deletes its devices and what waits for them'),
    ((select count(*) = 4 and bool_and(relrowsecurity and not has_table_privilege('anon', oid, 'select, insert, update, delete')
        and not has_table_privilege('authenticated', oid, 'select, insert, update, delete') and has_table_privilege('service_role', oid, 'select')
        and has_table_privilege('service_role', oid, 'delete')) from pg_class where relnamespace = 'public'::regnamespace
        and relname in ('push_devices', 'push_queue', 'push_counts', 'push_talks')), 'only the backend reads and writes the tables (4)'),
    ((select count(*) = 6 and bool_and(prosecdef and has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
        and not has_function_privilege('authenticated', oid, 'execute')) from pg_proc where pronamespace = 'public'::regnamespace
        and proname in ('push_device_add', 'push_claim', 'push_report', 'push_numbers', 'push_busy_rooms', 'push_talking')), 'the functions (6) are for the backend only'),
    ((select count(*) = 1 from pg_trigger where tgrelid = 'public.notifications'::regclass and tgname = 'push_queue_new' and tgenabled = 'O'),
        'every new notification goes to the devices'),
    ((select count(*) = 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'push_claim' and prosrc like '%next as materialized%'),
        'no more is taken out at once than asked for'),
    (not exists (select 1 from pg_publication_tables where tablename in ('push_devices', 'push_queue', 'push_counts', 'push_talks')), 'nothing of it goes out live')
) checks (ok, what);
