-- FIFA-IQ: profile details (bio, public leaderboard name and visibility)
-- Run in the Supabase SQL editor after supabase_avatars.sql. Safe to re-run.
--
-- public.profiles is a table from early in the project that the earlier
-- migrations never created (public.feedback references it). This file documents
-- it and extends it; it never replaces or drops it. On an existing project the
-- "create table if not exists" below does nothing; it is there so a new project
-- (the demo project, CI) gets the same table.
--
-- profiles.role is a leftover label. It is NEVER used for authorisation: admin
-- rights come only from auth.users.raw_app_meta_data (app_metadata), which users
-- cannot change.
--
-- Only the backend (service role) writes this table, after validating input;
-- signed-in users may read their own row. The limits are enforced here too.

create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    full_name text,
    role text default 'User' check (role in ('User', 'Analyst', 'Research', 'Admin')),
    created_at timestamptz not null default timezone('utc'::text, now())
);

comment on column public.profiles.role is
    'Legacy label. Never used for authorisation: admin rights live only in app_metadata.';

alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists leaderboard_name text;
alter table public.profiles add column if not exists show_on_leaderboard boolean not null default true;
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'profiles_bio_length') then
        alter table public.profiles add constraint profiles_bio_length
            check (bio is null or char_length(bio) <= 160);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'profiles_leaderboard_name_length') then
        alter table public.profiles add constraint profiles_leaderboard_name_length
            check (leaderboard_name is null or char_length(btrim(leaderboard_name)) between 2 and 30);
    end if;
end;
$$;

-- Every user has a row (the backend also creates a missing one on first use).
insert into public.profiles (id, full_name)
select u.id, u.raw_user_meta_data ->> 'full_name' from auth.users u
on conflict (id) do nothing;

-- Browser clients may read their own row and write nothing.
alter table public.profiles enable row level security;
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
    for select to authenticated using (auth.uid() = id);
