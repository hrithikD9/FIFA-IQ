-- FIFA-IQ: deleted notifications (supabase_notifications_dismissed.sql).
-- A dismissed row keeps the same event from being sent again; browsers can only read their own
-- notifications, also after the older files are run again.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails with "TEST FAILED".

begin;

create function pg_temp.check_that(ok boolean, what text) returns void language plpgsql as $$
begin
    if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if;
end;
$$;
/** Browsers read their own rows, which Realtime needs, and nothing more. */
create function pg_temp.check_access(at text) returns void language plpgsql as $$
begin
    perform pg_temp.check_that(not exists (
        select 1 from unnest(array['anon', 'authenticated']) r
        where has_any_column_privilege(r, 'public.notifications', 'insert, update')
           or has_table_privilege(r, 'public.notifications', 'delete, truncate')), at || ': a browser can write to notifications');
    perform pg_temp.check_that(
        (select array_agg(policyname || ' ' || cmd) from pg_policies where schemaname = 'public' and tablename = 'notifications')
        = '{notifications_select_own SELECT}', at || ': notifications has other policies than reading your own');
    perform pg_temp.check_that(
        has_table_privilege('authenticated', 'public.notifications', 'select')
        and (select relrowsecurity from pg_class where oid = 'public.notifications'::regclass), at || ': users can''t read their own, or read all');
end;
$$;

select pg_temp.check_access('after the migrations') \g /dev/null

-- Running the older files again gives no write access back.
\ir ../../supabase_notifications.sql
\ir ../../supabase_security_policies.sql
select pg_temp.check_access('after running the older files again') \g /dev/null

-- A database as it was before: the old policies and rights, and a notification.
insert into auth.users (id) values ('90000000-0000-0000-0000-000000000001');
insert into public.notifications (id, user_id, kind, title, dedupe_key) values (-1, '90000000-0000-0000-0000-000000000001', 'result', 'FT', 'result:1');
alter table public.notifications drop column dismissed_at;
create policy "notifications_update_own" on public.notifications for update to authenticated using (auth.uid() = user_id);
create policy "notifications_delete_own" on public.notifications for delete to authenticated using (auth.uid() = user_id);
grant insert, delete, truncate on public.notifications to anon, authenticated;
grant update (read_at) on public.notifications to authenticated;
\ir ../../supabase_notifications_dismissed.sql
\ir ../../supabase_notifications_dismissed.sql
select pg_temp.check_access('on a database with the old access') \g /dev/null
select pg_temp.check_that((select dismissed_at is null from public.notifications where id = -1), 'the migration hides or removes notifications') \g /dev/null

-- The backend dismisses it; the same event isn't added again, another one is.
set local role service_role;
update public.notifications set dismissed_at = now(), read_at = now() where id = -1;
insert into public.notifications (user_id, kind, title, dedupe_key) values
    ('90000000-0000-0000-0000-000000000001', 'result', 'FT again', 'result:1'), ('90000000-0000-0000-0000-000000000001', 'result', 'FT 2', 'result:2')
    on conflict (user_id, dedupe_key) do nothing;
select pg_temp.check_that(
    (select array_agg(title) from public.notifications where user_id = '90000000-0000-0000-0000-000000000001' and dismissed_at is null) = '{"FT 2"}',
    'a dismissed event is sent again, or stops others') \g /dev/null
reset role;

rollback;
