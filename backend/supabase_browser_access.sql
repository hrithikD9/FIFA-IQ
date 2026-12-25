-- FIFA-IQ: close leftover browser access
-- Run in the Supabase SQL editor after supabase_moderation_log.sql. Safe to re-run; deletes no rows.
--
-- Databases from early in the project have policies made in the Supabase dashboard that no
-- migration knew about. Two were open to everyone: reading all predictions, and inserting
-- predictions for any user. A user could also write anything into their own notification_prefs,
-- which stopped the notifier for everybody.
--
-- The app needs none of this: the backend uses the service-role key, which bypasses RLS.

-- predictions: read and delete your own rows, nothing else.
drop policy if exists "Allow server inserts on predictions" on public.predictions;
drop policy if exists "Public predictions are viewable by everyone" on public.predictions;
drop policy if exists "Users can delete own predictions" on public.predictions;
drop policy if exists "Users can insert own predictions" on public.predictions;
drop policy if exists "Users can insert their own predictions" on public.predictions;
drop policy if exists "Users can read own predictions" on public.predictions;
drop policy if exists "Users can update their own predictions" on public.predictions;
drop policy if exists "Users can view their own predictions" on public.predictions;
drop policy if exists "predictions_select_own" on public.predictions;
create policy "predictions_select_own" on public.predictions
    for select to authenticated using (auth.uid() = user_id);
drop policy if exists "predictions_delete_own" on public.predictions;
create policy "predictions_delete_own" on public.predictions
    for delete to authenticated using (auth.uid() = user_id);

-- notification_prefs: backend only.
drop policy if exists "notification_prefs_own" on public.notification_prefs;

-- profiles: one policy to read your own row, whatever an older one is called.
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
    for select to authenticated using (auth.uid() = id);
do $$
declare p record;
begin
    for p in select policyname from pg_policies
             where schemaname = 'public' and tablename = 'profiles'
               and cmd = 'SELECT' and policyname <> 'profiles_select_own'
    loop
        execute format('drop policy %I on public.profiles', p.policyname);
    end loop;
end $$;

-- feedback: an old table the app doesn't use. No migration creates it, so most databases don't have it.
do $$
begin
    if to_regclass('public.feedback') is not null then
        drop policy if exists "Users can submit feedback" on public.feedback;
        alter table public.feedback enable row level security;
        revoke all on public.feedback from anon, authenticated;
    end if;
end $$;

-- RLS on, and no write access either: these tables stay closed even if RLS is ever turned off.
alter table public.teams enable row level security;
alter table public.matches enable row level security;
alter table public.predictions enable row level security;
alter table public.profiles enable row level security;
alter table public.notification_prefs enable row level security;
revoke insert, update, delete, truncate on public.teams, public.matches, public.profiles from anon, authenticated;
revoke insert, update, truncate on public.predictions from anon, authenticated;
revoke delete on public.predictions from anon;
revoke all on public.notification_prefs from anon, authenticated;
