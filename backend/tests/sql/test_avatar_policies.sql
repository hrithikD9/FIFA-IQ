-- FIFA-IQ: user A cannot add, replace or delete user B's profile photo (supabase_avatars.sql).
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

insert into auth.users (id, email) values
    ('a0000000-0000-0000-0000-00000000000a', 'avatar-a@example.invalid'),
    ('b0000000-0000-0000-0000-00000000000b', 'avatar-b@example.invalid');

-- The copy of B's photo that other people see, made by the backend.
insert into storage.objects (bucket_id, name) values ('avatars', 'shown/b-copy');

-- B uploads their own photo.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-0000-0000-00000000000b', true);
insert into storage.objects (bucket_id, name, owner)
values ('avatars', 'b0000000-0000-0000-0000-00000000000b/avatar.webp', 'b0000000-0000-0000-0000-00000000000b');

-- A tries to write into B's folder, then uses their own.
select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-00000000000a', true);
do $$
declare
    refused boolean := false;
    n integer;
begin
    begin
        insert into storage.objects (bucket_id, name, owner)
        values ('avatars', 'b0000000-0000-0000-0000-00000000000b/avatar2.webp', 'a0000000-0000-0000-0000-00000000000a');
    exception when insufficient_privilege then refused := true;
    end;
    if not refused then raise exception 'TEST FAILED: A added a file in B''s folder' using errcode = 'TF001'; end if;

    update storage.objects set metadata = '{"by": "A"}' where name like 'b0000000-0000-0000-0000-00000000000b/%';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: A replaced B''s photo' using errcode = 'TF001'; end if;

    delete from storage.objects where name like 'b0000000-0000-0000-0000-00000000000b/%';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: A deleted B''s photo' using errcode = 'TF001'; end if;

    refused := false;
    begin  -- not even by naming the folder further down the path
        insert into storage.objects (bucket_id, name) values ('avatars', 'x/b0000000-0000-0000-0000-00000000000b/avatar.webp');
    exception when insufficient_privilege then refused := true;
    end;
    if not refused then raise exception 'TEST FAILED: A wrote outside their folder' using errcode = 'TF001'; end if;

    -- The copies other people see (app/services/photos.py) are the backend's: no adding, replacing, deleting or listing.
    refused := false;
    begin
        insert into storage.objects (bucket_id, name) values ('avatars', 'shown/another');
    exception when insufficient_privilege then refused := true;
    end;
    if not refused then raise exception 'TEST FAILED: A added a file in the backend''s folder' using errcode = 'TF001'; end if;
    select count(*) into n from storage.objects where name like 'shown/%';
    if n <> 0 then raise exception 'TEST FAILED: A listed the photos shown' using errcode = 'TF001'; end if;
    update storage.objects set metadata = '{"by": "A"}' where name = 'shown/b-copy';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: A replaced the copy of B''s photo' using errcode = 'TF001'; end if;
    delete from storage.objects where name = 'shown/b-copy';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'TEST FAILED: A deleted the copy of B''s photo' using errcode = 'TF001'; end if;

    insert into storage.objects (bucket_id, name, owner)
    values ('avatars', 'a0000000-0000-0000-0000-00000000000a/avatar.webp', 'a0000000-0000-0000-0000-00000000000a');
    refused := false;
    begin  -- nor by moving their own photo there
        update storage.objects set name = 'shown/a-copy' where name = 'a0000000-0000-0000-0000-00000000000a/avatar.webp';
    exception when insufficient_privilege then refused := true;
    end;
    if not refused then raise exception 'TEST FAILED: A moved a file to the backend''s folder' using errcode = 'TF001'; end if;
    update storage.objects set metadata = '{"v": 2}' where name = 'a0000000-0000-0000-0000-00000000000a/avatar.webp';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'TEST FAILED: A could not replace their own photo' using errcode = 'TF001'; end if;
end;
$$;

-- Signed out: no writes at all.
select set_config('request.jwt.claim.sub', '', true);
set local role anon;
do $$
declare
    refused boolean := false;
begin
    begin
        insert into storage.objects (bucket_id, name) values ('avatars', 'b0000000-0000-0000-0000-00000000000b/x.webp');
    exception when insufficient_privilege then refused := true;
    end;
    if not refused then raise exception 'TEST FAILED: a signed-out client wrote a photo' using errcode = 'TF001'; end if;
end;
$$;

reset role;
do $$
begin
    if (select metadata from storage.objects where name = 'b0000000-0000-0000-0000-00000000000b/avatar.webp') is not null
       or (select count(*) from storage.objects where name like 'b0000000-0000-0000-0000-00000000000b/%') <> 1 then
        raise exception 'TEST FAILED: B''s folder changed' using errcode = 'TF001';
    end if;
    if (select count(*) from storage.objects where name = 'shown/b-copy' and metadata is null) <> 1 then
        raise exception 'TEST FAILED: the copy of B''s photo changed' using errcode = 'TF001';
    end if;
    if not (select public and file_size_limit = 5242880 and not ('image/svg+xml' = any (allowed_mime_types))
            from storage.buckets where id = 'avatars') then
        raise exception 'TEST FAILED: avatars bucket settings' using errcode = 'TF001';
    end if;
    raise notice 'Avatar policy tests passed.';
end;
$$;

rollback;
