-- Who can do what, one line each: policies, row-level security, privileges on tables, columns,
-- functions and schemas, and what the functions and triggers do.
-- run.sh compares it before and after running each migration again. Changes nothing.

with acl as (
    select 'relation ' || oid::regclass as what,
           coalesce(relacl, acldefault((case relkind when 'S' then 's' else 'r' end)::"char", relowner)) as acl
    from pg_class
    where relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and relkind in ('r', 'v', 'm', 'S')
    union all
    select 'column ' || a.attrelid::regclass || '.' || a.attname, a.attacl
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and a.attacl is not null and not a.attisdropped
    union all
    select 'function ' || oid::regprocedure, coalesce(proacl, acldefault('f', proowner))
    from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
    union all
    select 'schema ' || nspname, coalesce(nspacl, acldefault('n', nspowner))
    from pg_namespace where nspname in ('public', 'private')
)
select line from (
    select what || ': ' || g.privilege_type || ' for ' || case g.grantee when 0 then 'everyone' else g.grantee::regrole::text end as line
    from acl, aclexplode(acl.acl) g
    union all
    select format('policy %s on %s.%s: %s %s for %s using (%s) check (%s)',
                  policyname, schemaname, tablename, permissive, cmd, roles, qual, with_check)
    from pg_policies
    union all
    select format('row-level security on %s: %s', oid::regclass, relrowsecurity)
    from pg_class where relnamespace in ('public'::regnamespace, 'storage'::regnamespace) and relkind = 'r'
    union all
    select 'function body ' || oid::regprocedure || ': ' || md5(pg_get_functiondef(oid))
    from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace) and prokind = 'f'
    union all
    select 'trigger on ' || tgrelid::regclass || ': ' || tgenabled::text || ' ' || pg_get_triggerdef(oid)
    from pg_trigger where not tgisinternal
) lines
order by line collate "C";
