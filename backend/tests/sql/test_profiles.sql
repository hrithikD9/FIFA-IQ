-- FIFA-IQ: profiles (supabase_profiles.sql): limits in the database, own-row read, no browser writes.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

insert into auth.users (id, email) values
    ('a0000000-0000-0000-0000-0000000000a1', 'profile-a@example.invalid'),
    ('b0000000-0000-0000-0000-0000000000b1', 'profile-b@example.invalid');
insert into public.profiles (id) values
    ('a0000000-0000-0000-0000-0000000000a1'), ('b0000000-0000-0000-0000-0000000000b1');

do $$
declare
    refused boolean;
begin
    if not (select show_on_leaderboard from public.profiles where id = 'a0000000-0000-0000-0000-0000000000a1') then
        raise exception 'TEST FAILED: leaderboard switch should default to on' using errcode = 'TF001';
    end if;
    update public.profiles set bio = repeat('x', 160), leaderboard_name = 'Al' where id = 'a0000000-0000-0000-0000-0000000000a1';

    refused := false;
    begin update public.profiles set bio = repeat('x', 161) where id = 'a0000000-0000-0000-0000-0000000000a1';
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: bio over 160 characters' using errcode = 'TF001'; end if;

    refused := false;
    begin update public.profiles set leaderboard_name = ' A ' where id = 'a0000000-0000-0000-0000-0000000000a1';
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: one-character leaderboard name' using errcode = 'TF001'; end if;

    refused := false;
    begin update public.profiles set leaderboard_name = repeat('n', 31) where id = 'a0000000-0000-0000-0000-0000000000a1';
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: leaderboard name over 30 characters' using errcode = 'TF001'; end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
do $$
declare
    refused boolean := false;
begin
    if (select count(*) from public.profiles) <> 1 then
        raise exception 'TEST FAILED: a user can see other profiles' using errcode = 'TF001';
    end if;
    begin update public.profiles set role = 'Admin' where id = 'a0000000-0000-0000-0000-0000000000a1';
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a user changed their own profile row' using errcode = 'TF001'; end if;
    raise notice 'Profile tests passed.';
end;
$$;

rollback;
