-- FIFA-IQ: moderation log and short mutes
-- Run in the Supabase SQL editor after supabase_comment_replies.sql. Safe to re-run.
--
-- Roles are not stored here: they live in Supabase Auth's app_metadata, which users can't change.
-- Only the backend (service role) reads or writes these tables.

-- Who did what to which comment or user, and when. Names are looked up when the log is shown,
-- so a deleted account leaves no name behind.
create table if not exists public.moderation_log (
    id bigint generated always as identity primary key,
    created_at timestamptz not null default now(),
    actor_id uuid references auth.users (id) on delete set null,
    action text not null,
    target_user_id uuid references auth.users (id) on delete set null,
    comment_id bigint,        -- no foreign key: the entry outlives a removed comment
    external_match_id bigint,
    comment_text text,        -- the comment as it was
    muted_until timestamptz
);

-- When the person's account is deleted, their text goes too.
create or replace function public.moderation_log_forget_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.target_user_id is null then new.comment_text := null; end if;
    return new;
end;
$$;

revoke execute on function public.moderation_log_forget_text() from public, anon, authenticated;

drop trigger if exists moderation_log_forget_text on public.moderation_log;
create trigger moderation_log_forget_text before update of target_user_id on public.moderation_log
    for each row execute function public.moderation_log_forget_text();

-- One mute per user; it ends by itself. `id` is what the app shows instead of the user's id.
create table if not exists public.user_mutes (
    user_id uuid primary key references auth.users (id) on delete cascade,
    id bigint generated always as identity unique,
    created_at timestamptz not null default now(),
    muted_until timestamptz not null
);

alter table public.moderation_log enable row level security;
alter table public.user_mutes enable row level security;
revoke all on public.moderation_log, public.user_mutes from anon, authenticated;
grant select, insert, update, delete on public.moderation_log, public.user_mutes to service_role;
