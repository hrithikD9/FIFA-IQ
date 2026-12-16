-- Legends: the GOAT and the Hall of Fame (see backend/data/legends/ATTRIBUTION.md).
-- Filled only by `python -m scripts.legends_seed` (service role) from the committed files in
-- backend/data/legends/, never by the app; read by everyone, through legends_page() and
-- legend_detail(). Every Wikipedia text, honour and photo is stored with its source and
-- the tables refuse one without. Safe to run more than once.

create schema if not exists extensions;
create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- Search key: lower case, accents removed ("Pelé" and "pele" both give "pele").
create or replace function public.legend_key(t text) returns text
language sql stable
set search_path = ''
as $$ select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(t, ''))) $$;

create table if not exists public.legends (
    qid text primary key check (qid ~ '^Q[0-9]+$'),
    sort_order integer not null,
    is_goat boolean not null default false,
    name text not null check (name <> ''),
    full_name text,
    nicknames text[] not null default '{}',
    birth_date date,
    birth_year integer,
    birth_place text,
    death_date date,
    death_year integer,
    death_place text,
    citizenship text[] not null default '{}',
    height_cm integer check (height_cm between 140 and 220),
    positions text[] not null default '{}',
    position_group text check (position_group in ('Goalkeeper', 'Defender', 'Midfielder', 'Forward')),
    nation text,
    nation_code text,
    continent text,
    career_first integer,
    career_last integer,
    career_present boolean not null default false,
    decades integer[] not null default '{}',
    comebacks jsonb not null default '[]'::jsonb,
    honours_url text check (honours_url ~ '^https://'),
    bio_en text,
    bio_en_url text check (bio_en_url ~ '^https://'),
    bio_bn text,
    bio_bn_url text check (bio_bn_url ~ '^https://'),
    search_key text not null default '',
    wikidata_revision bigint,
    enwiki_revision bigint,
    imported_at timestamptz,
    seeded_at timestamptz not null default now(),
    check (bio_en is null or bio_en_url is not null),  -- Wikipedia text never without its article
    check (bio_bn is null or bio_bn_url is not null),
    check (career_last is null or career_first <= career_last)
);

create table if not exists public.legend_clubs (
    legend_qid text not null references public.legends (qid) on delete cascade,
    position integer not null,
    club_qid text,
    name text not null,
    name_key text not null default '',
    start_year integer,
    end_year integer,
    apps integer,
    goals integer,
    first_team boolean not null,
    primary key (legend_qid, position)
);

create table if not exists public.legend_national_teams (
    legend_qid text not null references public.legends (qid) on delete cascade,
    position integer not null,
    team_qid text,
    name text not null,
    start_year integer,
    end_year integer,
    apps integer,
    goals integer,
    senior boolean not null,
    primary key (legend_qid, position)
);

-- Individual awards (Wikidata) and team honours (hand-checked, Messi only). Each with its source.
create table if not exists public.legend_awards (
    legend_qid text not null references public.legends (qid) on delete cascade,
    position integer not null,
    kind text not null check (kind in ('award', 'honour')),
    name text not null,
    team text,
    season text,
    year integer,
    award_qid text,
    curated boolean not null default false,
    source text not null check (source ~ '^https://'),
    check (kind = 'award' or curated),  -- a team honour only from the hand-checked list
    primary key (legend_qid, position)
);

create table if not exists public.legend_media (
    legend_qid text not null references public.legends (qid) on delete cascade,
    position integer not null,
    kind text not null check (kind in ('portrait', 'photo')),
    file text not null,
    url text not null check (url ~ '^https://'),
    width integer,
    height integer,
    author text not null check (author <> ''),
    licence text not null check (licence ~ '^(CC0|CC BY(-SA)? [0-9.]+( [a-z]{2})?|Public domain)$'),
    licence_url text,
    source text not null check (source ~ '^https://commons\.wikimedia\.org/'),
    caption text,
    restrictions text[] not null default '{}',
    primary key (legend_qid, position)
);
create unique index if not exists legend_media_one_portrait on public.legend_media (legend_qid) where kind = 'portrait';

create table if not exists public.legend_sources (
    legend_qid text not null references public.legends (qid) on delete cascade,
    position integer not null,
    label text not null,
    url text not null check (url ~ '^https://'),
    licence text,
    primary key (legend_qid, position)
);

-- Search and filters.
create index if not exists legends_search_key on public.legends using gin (search_key extensions.gin_trgm_ops);
create index if not exists legends_decades on public.legends using gin (decades);
create index if not exists legends_position_group on public.legends (position_group);
create index if not exists legends_nation_code on public.legends (nation_code);
create index if not exists legends_continent on public.legends (continent);
create index if not exists legends_sort_order on public.legends (sort_order);
create index if not exists legend_clubs_club_qid on public.legend_clubs (club_qid);
create index if not exists legend_clubs_name_key on public.legend_clubs using gin (name_key extensions.gin_trgm_ops);

comment on table public.legends is
    'Legends page: one row per legend, from backend/data/legends/<qid>.json. Everyone reads; only the service role writes.';

-- Public read, write by the service role only.
do $$
declare
    t text;
begin
    foreach t in array array['legends', 'legend_clubs', 'legend_national_teams', 'legend_awards', 'legend_media', 'legend_sources'] loop
        execute format('alter table public.%I enable row level security', t);
        execute format('revoke all on table public.%I from anon, authenticated', t);
        execute format('grant select on table public.%I to anon, authenticated', t);
        execute format('drop policy if exists "Legends are public" on public.%I', t);
        execute format('create policy "Legends are public" on public.%I for select to anon, authenticated using (true)', t);
    end loop;
end;
$$;

-- One page of the Hall of Fame (12 a page by default), with the filter values that exist. The
-- GOAT has his own card above the list, so the unfiltered list leaves him out; a search or
-- filter includes him when he matches. era: a decade (1970 = any first-team season in
-- the 1970s); nation: name or code; club: Wikidata id or part of a first-team club's name;
-- q: part of the name, full name, nickname, nation or a first-team club, accents ignored.
create or replace function public.legends_page(
    p_era integer default null,
    p_nation text default null,
    p_continent text default null,
    p_position text default null,
    p_club text default null,
    p_q text default null,
    p_page integer default 1,
    p_page_size integer default 12
) returns jsonb
language sql stable
set search_path = ''
as $$
    with args as (
        select nullif(public.legend_key(trim(p_q)), '') as q,
               nullif(public.legend_key(trim(p_club)), '') as club,
               greatest(coalesce(p_page, 1), 1) as page,
               least(greatest(coalesce(p_page_size, 12), 1), 48) as size
    ),
    hits as (
        select l.* from public.legends l, args a
        where (not l.is_goat or p_era is not null or coalesce(nullif(p_nation, ''), nullif(p_continent, ''), nullif(p_position, ''), a.club, a.q) is not null)
          and (p_era is null or l.decades @> array[p_era])
          and (nullif(p_nation, '') is null or lower(l.nation) = lower(p_nation) or l.nation_code = lower(p_nation))
          and (nullif(p_continent, '') is null or lower(l.continent) = lower(p_continent))
          and (nullif(p_position, '') is null or l.position_group = p_position)
          and (a.club is null or exists (
                select 1 from public.legend_clubs c
                where c.legend_qid = l.qid and c.first_team
                  and (c.club_qid = p_club or c.name_key like '%' || replace(replace(replace(a.club, '\', '\\'), '%', '\%'), '_', '\_') || '%')))
          and (a.q is null or l.search_key like '%' || replace(replace(replace(a.q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    ),
    page as (
        select h.* from hits h, args a
        order by h.sort_order, h.qid
        limit (select size from args) offset ((select page from args) - 1) * (select size from args)
    ),
    everyone as (select * from public.legends)
    select jsonb_build_object(
        'page', (select page from args),
        'page_size', (select size from args),
        'total', (select count(*) from hits),
        'items', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', p.qid, 'goat', p.is_goat, 'name', p.name, 'nation', p.nation, 'nation_code', p.nation_code,
                'continent', p.continent, 'position_group', p.position_group,
                'career', jsonb_build_object('first', p.career_first, 'last', p.career_last, 'present', p.career_present),
                'portrait', (select jsonb_build_object('url', m.url, 'width', m.width, 'height', m.height, 'author', m.author,
                                                       'licence', m.licence, 'licence_url', m.licence_url, 'source', m.source)
                             from public.legend_media m where m.legend_qid = p.qid and m.kind = 'portrait')
            ) order by p.sort_order, p.qid)
            from page p), '[]'::jsonb),
        'filters', jsonb_build_object(
            'decades', coalesce((select jsonb_agg(d order by d) from (select distinct unnest(decades) d from everyone) x), '[]'::jsonb),
            'continents', coalesce((select jsonb_agg(c order by c) from (select distinct continent c from everyone where continent is not null) x), '[]'::jsonb),
            'nations', coalesce((select jsonb_agg(jsonb_build_object('name', n, 'code', code, 'continent', cont) order by n)
                                 from (select distinct nation n, nation_code code, continent cont from everyone where nation is not null) x), '[]'::jsonb),
            'positions', '["Goalkeeper", "Defender", "Midfielder", "Forward"]'::jsonb
        )
    )
$$;

-- One legend, everything the detail page shows; null if there is none.
create or replace function public.legend_detail(p_qid text) returns jsonb
language sql stable
set search_path = ''
as $$
    select jsonb_build_object(
        'id', l.qid, 'goat', l.is_goat, 'name', l.name, 'full_name', l.full_name, 'nicknames', to_jsonb(l.nicknames),
        'birth', jsonb_build_object('date', l.birth_date, 'year', l.birth_year, 'place', l.birth_place),
        'death', case when l.death_year is null then null
                      else jsonb_build_object('date', l.death_date, 'year', l.death_year, 'place', l.death_place) end,
        'citizenship', to_jsonb(l.citizenship), 'height_cm', l.height_cm,
        'positions', to_jsonb(l.positions), 'position_group', l.position_group,
        'nation', l.nation, 'nation_code', l.nation_code, 'continent', l.continent,
        'career', jsonb_build_object('first', l.career_first, 'last', l.career_last, 'present', l.career_present),
        'decades', to_jsonb(l.decades), 'comebacks', l.comebacks, 'honours_url', l.honours_url,
        'bio', jsonb_build_object(
            'en', case when l.bio_en is null then null else jsonb_build_object('text', l.bio_en, 'url', l.bio_en_url) end,
            'bn', case when l.bio_bn is null then null else jsonb_build_object('text', l.bio_bn, 'url', l.bio_bn_url) end),
        'clubs', coalesce((select jsonb_agg(jsonb_build_object('id', c.club_qid, 'name', c.name, 'start', c.start_year, 'end', c.end_year,
                                                               'apps', c.apps, 'goals', c.goals, 'first_team', c.first_team) order by c.position)
                           from public.legend_clubs c where c.legend_qid = l.qid), '[]'::jsonb),
        'national_teams', coalesce((select jsonb_agg(jsonb_build_object('id', n.team_qid, 'name', n.name, 'start', n.start_year, 'end', n.end_year,
                                                                        'apps', n.apps, 'goals', n.goals, 'senior', n.senior) order by n.position)
                                    from public.legend_national_teams n where n.legend_qid = l.qid), '[]'::jsonb),
        'awards', coalesce((select jsonb_agg(jsonb_build_object('name', a.name, 'year', a.year, 'source', a.source) order by a.position)
                            from public.legend_awards a where a.legend_qid = l.qid and a.kind = 'award'), '[]'::jsonb),
        'honours', coalesce((select jsonb_agg(jsonb_build_object('team', a.team, 'competition', a.name, 'season', a.season,
                                                                 'source', a.source, 'curated', a.curated) order by a.position)
                             from public.legend_awards a where a.legend_qid = l.qid and a.kind = 'honour' and a.curated), '[]'::jsonb),
        'portrait', (select jsonb_build_object('url', m.url, 'width', m.width, 'height', m.height, 'author', m.author, 'licence', m.licence,
                                               'licence_url', m.licence_url, 'source', m.source, 'caption', m.caption)
                     from public.legend_media m where m.legend_qid = l.qid and m.kind = 'portrait'),
        'photos', coalesce((select jsonb_agg(jsonb_build_object('url', m.url, 'width', m.width, 'height', m.height, 'author', m.author,
                                                                'licence', m.licence, 'licence_url', m.licence_url, 'source', m.source,
                                                                'caption', m.caption) order by m.position)
                            from public.legend_media m where m.legend_qid = l.qid and m.kind = 'photo'), '[]'::jsonb),
        'sources', coalesce((select jsonb_agg(jsonb_build_object('label', s.label, 'url', s.url, 'licence', s.licence) order by s.position)
                             from public.legend_sources s where s.legend_qid = l.qid), '[]'::jsonb),
        'imported_at', l.imported_at
    )
    from public.legends l where l.qid = p_qid
$$;

-- Seeding (service role only): one legend from its import file (backend/data/legends/<qid>.json),
-- replacing what was there. legends_prune removes legends no longer on the list.
create or replace function public.legends_upsert(p jsonb, p_sort integer) returns void
language plpgsql
set search_path = ''
as $$
declare
    q text := p->>'qid';
begin
    insert into public.legends as l (
        qid, sort_order, is_goat, name, full_name, nicknames, birth_date, birth_year, birth_place,
        death_date, death_year, death_place, citizenship, height_cm, positions, position_group,
        nation, nation_code, continent, career_first, career_last, career_present, decades, comebacks,
        honours_url, bio_en, bio_en_url, bio_bn, bio_bn_url, search_key, wikidata_revision, enwiki_revision,
        imported_at, seeded_at)
    values (
        q, p_sort, coalesce((p->>'goat')::boolean, false), p->>'name', p->>'full_name',
        array(select jsonb_array_elements_text(coalesce(p->'nicknames', '[]'))),
        (p#>>'{birth,date}')::date, (p#>>'{birth,year}')::integer, p#>>'{birth,place}',
        (p#>>'{death,date}')::date, (p#>>'{death,year}')::integer, p#>>'{death,place}',
        array(select jsonb_array_elements_text(coalesce(p->'citizenship', '[]'))),
        (p->>'height_cm')::integer,
        array(select jsonb_array_elements_text(coalesce(p->'positions', '[]'))),
        p->>'position_group', p->>'nation', p->>'nation_code', p->>'continent',
        (p#>>'{career,first}')::integer, (p#>>'{career,last}')::integer, coalesce((p#>>'{career,present}')::boolean, false),
        array(select (jsonb_array_elements_text(coalesce(p->'decades', '[]')))::integer),
        coalesce(p->'comebacks', '[]'), p->>'honours_url',
        p#>>'{bio,en,text}', p#>>'{bio,en,url}', p#>>'{bio,bn,text}', p#>>'{bio,bn,url}',
        public.legend_key(concat_ws(' ', p->>'name', p->>'full_name',
            (select string_agg(x, ' ') from jsonb_array_elements_text(coalesce(p->'nicknames', '[]')) x),
            p->>'nation',
            (select string_agg(c->>'name', ' ') from jsonb_array_elements(coalesce(p->'clubs', '[]')) c
             where (c->>'first_team')::boolean))),
        (p#>>'{revisions,wikidata}')::bigint, (p#>>'{revisions,enwiki}')::bigint,
        (p->>'imported_at')::timestamptz, now())
    on conflict (qid) do update set
        sort_order = excluded.sort_order, is_goat = excluded.is_goat, name = excluded.name, full_name = excluded.full_name,
        nicknames = excluded.nicknames, birth_date = excluded.birth_date, birth_year = excluded.birth_year,
        birth_place = excluded.birth_place, death_date = excluded.death_date, death_year = excluded.death_year,
        death_place = excluded.death_place, citizenship = excluded.citizenship, height_cm = excluded.height_cm,
        positions = excluded.positions, position_group = excluded.position_group, nation = excluded.nation,
        nation_code = excluded.nation_code, continent = excluded.continent, career_first = excluded.career_first,
        career_last = excluded.career_last, career_present = excluded.career_present, decades = excluded.decades,
        comebacks = excluded.comebacks, honours_url = excluded.honours_url, bio_en = excluded.bio_en,
        bio_en_url = excluded.bio_en_url, bio_bn = excluded.bio_bn, bio_bn_url = excluded.bio_bn_url,
        search_key = excluded.search_key, wikidata_revision = excluded.wikidata_revision,
        enwiki_revision = excluded.enwiki_revision, imported_at = excluded.imported_at, seeded_at = now();

    delete from public.legend_clubs where legend_qid = q;
    delete from public.legend_national_teams where legend_qid = q;
    delete from public.legend_awards where legend_qid = q;
    delete from public.legend_media where legend_qid = q;
    delete from public.legend_sources where legend_qid = q;

    insert into public.legend_clubs (legend_qid, position, club_qid, name, name_key, start_year, end_year, apps, goals, first_team)
    select q, i, c->>'qid', c->>'name', public.legend_key(c->>'name'), (c->>'start')::integer, (c->>'end')::integer,
           (c->>'apps')::integer, (c->>'goals')::integer, coalesce((c->>'first_team')::boolean, false)
    from jsonb_array_elements(coalesce(p->'clubs', '[]')) with ordinality as t(c, i);

    insert into public.legend_national_teams (legend_qid, position, team_qid, name, start_year, end_year, apps, goals, senior)
    select q, i, n->>'qid', n->>'name', (n->>'start')::integer, (n->>'end')::integer,
           (n->>'apps')::integer, (n->>'goals')::integer, coalesce((n->>'senior')::boolean, false)
    from jsonb_array_elements(coalesce(p->'national_teams', '[]')) with ordinality as t(n, i);

    insert into public.legend_awards (legend_qid, position, kind, name, year, award_qid, source)
    select q, i, 'award', a->>'name', (a->>'year')::integer, a->>'qid', a->>'source'
    from jsonb_array_elements(coalesce(p->'awards', '[]')) with ordinality as t(a, i);

    insert into public.legend_awards (legend_qid, position, kind, name, team, season, curated, source)
    select q, 10000 + i, 'honour', h->>'competition', h->>'team', h->>'season', coalesce((h->>'curated')::boolean, false), h->>'source'
    from jsonb_array_elements(coalesce(p->'honours', '[]')) with ordinality as t(h, i);

    insert into public.legend_media (legend_qid, position, kind, file, url, width, height, author, licence, licence_url, source, caption, restrictions)
    select q, i - 1, case when i = 1 and p->'portrait' is not null and p->'portrait' <> 'null' then 'portrait' else 'photo' end,
           m->>'file', m->>'url', (m->>'width')::integer, (m->>'height')::integer, m->>'author', m->>'licence',
           m->>'licence_url', m->>'source', m->>'caption', array(select jsonb_array_elements_text(coalesce(m->'restrictions', '[]')))
    from jsonb_array_elements(
        case when p->'portrait' is null or p->'portrait' = 'null' then '[]'::jsonb else jsonb_build_array(p->'portrait') end
        || coalesce(p->'photos', '[]')) with ordinality as t(m, i);

    insert into public.legend_sources (legend_qid, position, label, url, licence)
    select q, i, s->>'label', s->>'url', s->>'licence'
    from jsonb_array_elements(coalesce(p->'sources', '[]')) with ordinality as t(s, i);
end;
$$;

create or replace function public.legends_prune(p_keep text[]) returns integer
language sql
set search_path = ''
as $$
    with gone as (delete from public.legends where not (qid = any (p_keep)) returning 1)
    select count(*)::integer from gone
$$;

revoke all on function public.legends_upsert(jsonb, integer) from public, anon, authenticated;
revoke all on function public.legends_prune(text[]) from public, anon, authenticated;
grant execute on function public.legends_upsert(jsonb, integer) to service_role;
grant execute on function public.legends_prune(text[]) to service_role;
grant execute on function public.legends_page(integer, text, text, text, text, text, integer, integer) to anon, authenticated, service_role;
grant execute on function public.legend_detail(text) to anon, authenticated, service_role;
grant execute on function public.legend_key(text) to anon, authenticated, service_role;
