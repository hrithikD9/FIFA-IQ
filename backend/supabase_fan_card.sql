-- FIFA-IQ: fan cards (public profiles)
-- Run in the Supabase SQL editor after supabase_comment_club.sql. Safe to re-run; makes nobody's card public.

-- public_id: what the app uses instead of the user's id. card_public: null = not chosen yet, which counts as private.
alter table public.profiles add column if not exists public_id uuid not null default gen_random_uuid();
alter table public.profiles add column if not exists card_public boolean;
create unique index if not exists idx_profiles_public_id on public.profiles (public_id);

insert into public.profiles (id, full_name)
select u.id, u.raw_user_meta_data ->> 'full_name' from auth.users u
on conflict (id) do nothing;

-- Profiles a moderator has hidden. A table of its own: people can read their own row in profiles.
create table if not exists public.hidden_profiles (
    user_id uuid primary key references auth.users (id) on delete cascade,
    created_at timestamptz not null default now()
);
alter table public.hidden_profiles enable row level security; -- backend only: no policies
revoke all on public.hidden_profiles from anon, authenticated;
grant select, insert, update, delete on public.hidden_profiles to service_role;

-- Everything the backend needs for one card, in one request. The person is found by their public id or by one
-- of their comments; null if there is none, or the viewer can't see that comment. The backend decides what is shown.
-- Comments are counted as the viewer sees them on the scorecards (see private.comment_visible); moderators
-- get no more than others here.
create or replace function public.fan_card(viewer uuid, season_start timestamptz, fan uuid default null, from_comment bigint default null, moderator boolean default false)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    with target as (
        select p.id from public.profiles p where p.public_id = fan
        union all
        select c.user_id
        from public.match_comments c
        left join public.match_comments parent on parent.id = c.parent_id
        where fan is null and c.id = from_comment
          and (moderator or (
              (c.hidden_at is null or c.user_id = viewer)
              and (parent.id is null or parent.hidden_at is null or parent.user_id = viewer)
          ))
    ),
    seen as (
        select c.id, c.parent_id, c.external_match_id, c.body, c.like_count, c.created_at
        from target t
        join public.match_comments c on c.user_id = t.id
        left join public.match_comments parent on parent.id = c.parent_id
        where (c.hidden_at is null or c.user_id = viewer)
          and (parent.id is null or parent.hidden_at is null or parent.user_id = viewer)
    )
    select jsonb_build_object(
        'user_id', u.id,
        'created_at', u.created_at,
        'user_metadata', coalesce(u.raw_user_meta_data, '{}') - 'email' - 'phone',
        'app_metadata', coalesce(u.raw_app_meta_data, '{}'),
        'profile', (select to_jsonb(p) from public.profiles p where p.id = u.id),
        'hidden', exists (select 1 from public.hidden_profiles h where h.user_id = u.id),
        'comments', (select count(*) from seen),
        'likes', (select coalesce(sum(s.like_count), 0) from seen s),
        'top', (select to_jsonb(s) from seen s where s.like_count > 0 order by s.like_count desc, s.id desc limit 1),
        'latest', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id desc), '[]') from (select * from seen order by id desc limit 5) l),
        'versus_ai', (
            select jsonb_build_object('matches', count(*), 'beaten', count(*) filter (where p.points > m.points))
            from public.league_picks p
            join public.league_model_picks m on m.external_match_id = p.external_match_id
            where p.user_id = u.id and p.kickoff >= season_start and p.graded_at is not null and m.graded_at is not null
        )
    )
    from auth.users u join target t on t.id = u.id;
$$;
revoke execute on function public.fan_card(uuid, timestamptz, uuid, bigint, boolean) from public, anon, authenticated;
grant execute on function public.fan_card(uuid, timestamptz, uuid, bigint, boolean) to service_role;
