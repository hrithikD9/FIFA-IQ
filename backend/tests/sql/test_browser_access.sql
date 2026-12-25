-- FIFA-IQ: supabase_browser_access.sql closes a database that still has the old dashboard policies.
-- (test_rls_user_tables.sql covers what a signed-in browser can do after a fresh setup.)
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

-- The state found on the live database on 25 December 2026.
create policy "Allow server inserts on predictions" on public.predictions for insert with check (true);
create policy "Public predictions are viewable by everyone" on public.predictions for select using (true);
create policy "Users can insert their own predictions" on public.predictions for insert with check (auth.uid() = user_id);
create policy "Users can update their own predictions" on public.predictions for update using (auth.uid() = user_id);
create policy "Users can view their own profile" on public.profiles for select using (auth.uid() = id);
create policy "notification_prefs_own" on public.notification_prefs for all to authenticated using (auth.uid() = user_id);
grant all on public.teams, public.matches, public.predictions, public.notification_prefs to anon, authenticated;
alter table public.teams disable row level security;
alter table public.matches disable row level security;
create table public.feedback (id bigint generated always as identity, message text);
create policy "Users can submit feedback" on public.feedback for insert with check (true);
insert into public.feedback (message) values ('kept');

\ir ../../supabase_browser_access.sql
\ir ../../supabase_browser_access.sql

do $$
declare
    t text;
    found text;
begin
    foreach t in array array['teams', 'matches', 'predictions', 'profiles', 'notification_prefs', 'feedback'] loop
        if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
            raise exception 'TEST FAILED: row-level security is off on %', t using errcode = 'TF001';
        end if;
        if has_table_privilege('anon', 'public.' || t, 'insert, update, delete, truncate')
           or has_table_privilege('authenticated', 'public.' || t, 'insert, update, truncate') then
            raise exception 'TEST FAILED: a browser can still write to %', t using errcode = 'TF001';
        end if;
        if not has_table_privilege('service_role', 'public.' || t, 'insert')
           or not has_table_privilege('service_role', 'public.' || t, 'update') then
            raise exception 'TEST FAILED: the backend lost access to %', t using errcode = 'TF001';
        end if;
    end loop;
    select string_agg(policyname, ', ' order by policyname) into found from pg_policies
        where schemaname = 'public' and tablename in ('predictions', 'profiles', 'notification_prefs', 'feedback');
    if found is distinct from 'predictions_delete_own, predictions_select_own, profiles_select_own' then
        raise exception 'TEST FAILED: unexpected policies: %', found using errcode = 'TF001';
    end if;
    if (select count(*) from public.feedback) <> 1 then
        raise exception 'TEST FAILED: feedback rows were deleted' using errcode = 'TF001';
    end if;
    raise notice 'Browser access tests passed.';
end;
$$;

rollback;
