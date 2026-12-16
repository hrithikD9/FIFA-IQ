-- FIFA-IQ: legends tables and functions (supabase_legends.sql).
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

select public.legends_upsert($j${
  "qid": "Q615", "goat": true, "name": "Lionel Messi", "full_name": "Lionel Andrés Messi Cuccitini",
  "birth": {"date": "1987-06-24", "year": 1987, "place": "Rosario"}, "death": null,
  "positions": ["forward"], "position_group": "Forward", "nation": "Argentina", "nation_code": "ar", "continent": "South America",
  "career": {"first": 2004, "last": null, "present": true}, "decades": [2000, 2010, 2020], "comebacks": [],
  "clubs": [{"qid": "Q7156", "name": "FC Barcelona", "start": 2004, "end": 2021, "apps": 520, "goals": 474, "first_team": true}],
  "national_teams": [{"qid": "Q79800", "name": "Argentina", "start": 2005, "end": 2026, "apps": 208, "goals": 126, "senior": true}],
  "awards": [{"qid": "Q166177", "name": "Ballon d'Or", "year": 2009, "source": "https://www.wikidata.org/wiki/Q615#P166"}],
  "honours": [{"team": "Argentina", "competition": "FIFA World Cup", "season": "2022", "source": "https://en.wikipedia.org/wiki/2022_FIFA_World_Cup", "curated": true}],
  "bio": {"en": {"text": "Argentine footballer.", "url": "https://en.wikipedia.org/wiki/Lionel_Messi"}, "bn": null},
  "portrait": {"file": "File:M.jpg", "url": "https://upload.wikimedia.org/m.jpg", "author": "Bryan Berlin", "licence": "CC BY-SA 4.0",
               "licence_url": "https://creativecommons.org/licenses/by-sa/4.0", "source": "https://commons.wikimedia.org/wiki/File:M.jpg", "restrictions": ["personality"]},
  "photos": [{"file": "File:M2.jpg", "url": "https://upload.wikimedia.org/m2.jpg", "author": "Ana", "licence": "CC0",
              "source": "https://commons.wikimedia.org/wiki/File:M2.jpg"}],
  "sources": [{"label": "Wikidata", "url": "https://www.wikidata.org/wiki/Q615", "licence": "CC0"}]
}$j$, 0);

select public.legends_upsert($j${
  "qid": "Q12897", "name": "Pelé", "nation": "Brazil", "nation_code": "br", "continent": "South America", "position_group": "Forward",
  "career": {"first": 1956, "last": 1977, "present": false}, "decades": [1950, 1960, 1970],
  "clubs": [{"qid": "Q80964", "name": "Santos FC", "start": 1956, "end": 1974, "first_team": true},
            {"qid": "Q1", "name": "New York Cosmos", "start": 1975, "end": 1977, "first_team": true}],
  "portrait": null, "photos": []
}$j$, 1);

select public.legends_upsert($j${
  "qid": "Q17515", "name": "Diego Maradona", "nation": "Argentina", "nation_code": "ar", "continent": "South America", "position_group": "Midfielder",
  "career": {"first": 1976, "last": 1997, "present": false}, "decades": [1970, 1980, 1990],
  "clubs": [{"qid": "Q7156", "name": "FC Barcelona", "start": 1982, "end": 1984, "first_team": true},
            {"qid": "Q2641", "name": "Napoli", "start": 1984, "end": 1991, "first_team": true}]
}$j$, 2);

select public.legends_upsert($j${
  "qid": "Q184362", "name": "Claude Makélélé", "nation": "France", "nation_code": "fr", "continent": "Europe", "position_group": "Midfielder",
  "career": {"first": 1991, "last": 2011, "present": false}, "decades": [1990, 2000, 2010],
  "clubs": [{"qid": "Q8682", "name": "Real Madrid CF", "start": 2000, "end": 2003, "first_team": true},
            {"qid": "Q9", "name": "Barcelona Youth 100%", "start": 1988, "end": 1990, "first_team": false}]
}$j$, 3);

do $$
declare
    r jsonb;
    n integer;
    refused boolean;
begin
    -- Unfiltered: everyone but the GOAT (he has his own card), in list order, 12 a page.
    r := public.legends_page();
    if (r->>'total')::int <> 3 or r->'items'->0->>'name' <> 'Pelé' or (r->>'page_size')::int <> 12 then
        raise exception 'TEST FAILED: default page %', r using errcode = 'TF001';
    end if;
    if r->'items' @> '[{"id": "Q615"}]' then raise exception 'TEST FAILED: the GOAT listed in the Hall of Fame' using errcode = 'TF001'; end if;
    if r->'items'->0->'portrait' <> 'null'::jsonb then raise exception 'TEST FAILED: portrait invented for Pelé' using errcode = 'TF001'; end if;
    if r->'filters'->'decades' <> '[1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020]'::jsonb then
        raise exception 'TEST FAILED: decades filter values %', r->'filters'->'decades' using errcode = 'TF001';
    end if;
    if r->'filters'->'continents' <> '["Europe", "South America"]'::jsonb then
        raise exception 'TEST FAILED: continents %', r->'filters'->'continents' using errcode = 'TF001';
    end if;

    -- Era: any first-team decade.
    r := public.legends_page(p_era => 1970);
    if (r->>'total')::int <> 2 then raise exception 'TEST FAILED: era 1970 gave %', r->>'total' using errcode = 'TF001'; end if;
    r := public.legends_page(p_era => 2020);
    if (r->>'total')::int <> 1 or r->'items'->0->>'id' <> 'Q615' or not (r->'items'->0->>'goat')::boolean then
        raise exception 'TEST FAILED: a filter includes the GOAT when he matches: %', r using errcode = 'TF001';
    end if;

    -- Nation by code or name, continent, position.
    if (public.legends_page(p_nation => 'ar')->>'total')::int <> 2 then raise exception 'TEST FAILED: nation code' using errcode = 'TF001'; end if;
    if (public.legends_page(p_nation => 'brazil')->>'total')::int <> 1 then raise exception 'TEST FAILED: nation name' using errcode = 'TF001'; end if;
    if (public.legends_page(p_continent => 'Europe')->>'total')::int <> 1 then raise exception 'TEST FAILED: continent' using errcode = 'TF001'; end if;
    if (public.legends_page(p_position => 'Midfielder')->>'total')::int <> 2 then raise exception 'TEST FAILED: position' using errcode = 'TF001'; end if;
    if (public.legends_page(p_position => 'Midfielder', p_nation => 'fr')->>'total')::int <> 1 then raise exception 'TEST FAILED: filters combine' using errcode = 'TF001'; end if;

    -- Club: by id or part of a first-team club's name; youth sides don't count.
    if (public.legends_page(p_club => 'Q7156')->>'total')::int <> 2 then raise exception 'TEST FAILED: club id' using errcode = 'TF001'; end if;
    r := public.legends_page(p_q => 'messi');
    if (r->>'total')::int <> 1 or r->'items'->0->>'id' <> 'Q615' then raise exception 'TEST FAILED: searching finds the GOAT' using errcode = 'TF001'; end if;
    if (public.legends_page(p_club => 'napoli')->>'total')::int <> 1 then raise exception 'TEST FAILED: club name' using errcode = 'TF001'; end if;
    if (public.legends_page(p_club => 'Barcelona Youth')->>'total')::int <> 0 then raise exception 'TEST FAILED: youth side matched' using errcode = 'TF001'; end if;

    -- Search: name, nation, club; accents and case ignored; wildcards are literal.
    r := public.legends_page(p_q => 'pele');
    if (r->>'total')::int <> 1 or r->'items'->0->>'id' <> 'Q12897' then raise exception 'TEST FAILED: "pele" finds Pelé' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => 'MAKELELE')->>'total')::int <> 1 then raise exception 'TEST FAILED: accents in search' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => 'france')->>'total')::int <> 1 then raise exception 'TEST FAILED: search by nation' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => 'cosmos')->>'total')::int <> 1 then raise exception 'TEST FAILED: search by club' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => '100%')->>'total')::int <> 0 then raise exception 'TEST FAILED: search by a youth club' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => '%')->>'total')::int <> 0 then raise exception 'TEST FAILED: %% is a wildcard' using errcode = 'TF001'; end if;
    if (public.legends_page(p_q => '  ')->>'total')::int <> 3 then raise exception 'TEST FAILED: blank search' using errcode = 'TF001'; end if;
    if (public.legends_page(p_nation => '', p_continent => '', p_position => '', p_club => ' ')->>'total')::int <> 3 then
        raise exception 'TEST FAILED: empty filters are no filters' using errcode = 'TF001';
    end if;

    -- Pagination.
    r := public.legends_page(p_page => 2, p_page_size => 2);
    if (r->>'total')::int <> 3 or jsonb_array_length(r->'items') <> 1 or r->'items'->0->>'id' <> 'Q184362' then
        raise exception 'TEST FAILED: page 2 %', r using errcode = 'TF001';
    end if;
    if jsonb_array_length(public.legends_page(p_page => 9)->'items') <> 0 then raise exception 'TEST FAILED: page past the end' using errcode = 'TF001'; end if;
    if (public.legends_page(p_page => -3)->>'page')::int <> 1 then raise exception 'TEST FAILED: page below 1' using errcode = 'TF001'; end if;
    if (public.legends_page(p_page_size => 1000)->>'page_size')::int <> 48 then raise exception 'TEST FAILED: page size cap' using errcode = 'TF001'; end if;

    -- Detail.
    if public.legend_detail('Q404') is not null then raise exception 'TEST FAILED: unknown legend' using errcode = 'TF001'; end if;
    r := public.legend_detail('Q615');
    if r->>'name' <> 'Lionel Messi' or not (r->>'goat')::boolean or r->'portrait'->>'author' <> 'Bryan Berlin'
       or jsonb_array_length(r->'photos') <> 1 or r->'honours'->0->>'source' is null or r->'awards'->0->>'name' <> 'Ballon d''Or'
       or r->'bio'->'en'->>'url' is null or r->'bio'->'bn' <> 'null'::jsonb or r->'death' <> 'null'::jsonb then
        raise exception 'TEST FAILED: detail %', r using errcode = 'TF001';
    end if;
    r := public.legend_detail('Q12897');
    if r->'portrait' <> 'null'::jsonb or r->'photos' <> '[]'::jsonb or r->'honours' <> '[]'::jsonb or r->'bio'->'en' <> 'null'::jsonb then
        raise exception 'TEST FAILED: missing data must stay missing %', r using errcode = 'TF001';
    end if;

    -- Re-seeding replaces, never duplicates.
    perform public.legends_upsert(jsonb_build_object('qid', 'Q12897', 'name', 'Pelé', 'clubs',
        '[{"name": "Santos FC", "first_team": true}]'::jsonb), 1);
    select count(*) into n from public.legend_clubs where legend_qid = 'Q12897';
    if n <> 1 then raise exception 'TEST FAILED: re-seed left % club rows', n using errcode = 'TF001'; end if;

    -- The tables refuse what has no source or no free licence.
    refused := false;
    begin
        insert into public.legend_awards (legend_qid, position, kind, name, season, curated, source)
        values ('Q615', 99, 'honour', 'Invented Cup', '2030', false, 'https://en.wikipedia.org/wiki/X');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a team honour that is not hand-checked' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.legend_awards (legend_qid, position, kind, name, curated, source) values ('Q615', 98, 'honour', 'Cup', true, null);
    exception when not_null_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: an honour without a source' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.legend_media (legend_qid, position, kind, file, url, author, licence, source)
        values ('Q615', 50, 'photo', 'File:X.jpg', 'https://upload.wikimedia.org/x.jpg', 'A', 'CC BY-NC 2.0', 'https://commons.wikimedia.org/wiki/File:X.jpg');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a non-free licence' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.legend_media (legend_qid, position, kind, file, url, author, licence, source)
        values ('Q615', 51, 'portrait', 'File:Y.jpg', 'https://upload.wikimedia.org/y.jpg', 'A', 'CC0', 'https://commons.wikimedia.org/wiki/File:Y.jpg');
    exception when unique_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: two portraits' using errcode = 'TF001'; end if;

    refused := false;
    begin
        update public.legends set bio_en_url = null where qid = 'Q615';
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: Wikipedia text without its link' using errcode = 'TF001'; end if;

    -- Prune.
    n := public.legends_prune(array['Q615', 'Q12897', 'Q17515']);
    if n <> 1 or exists (select 1 from public.legend_clubs where legend_qid = 'Q184362') then
        raise exception 'TEST FAILED: prune removed %', n using errcode = 'TF001';
    end if;
end;
$$;

-- Everyone reads; nobody but the service role writes.
set local role anon;
do $$
declare
    refused boolean;
begin
    if (select count(*) from public.legends) <> 3 then raise exception 'TEST FAILED: anon cannot read legends' using errcode = 'TF001'; end if;
    if (public.legends_page()->>'total')::int <> 2 then raise exception 'TEST FAILED: anon cannot use legends_page' using errcode = 'TF001'; end if;
    if public.legend_detail('Q615') is null then raise exception 'TEST FAILED: anon cannot read a legend' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.legends (qid, sort_order, name) values ('Q1', 9, 'Fake');
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: anon wrote a legend' using errcode = 'TF001'; end if;

    refused := false;
    begin
        update public.legend_media set author = 'me';
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: anon changed a photo credit' using errcode = 'TF001'; end if;

    refused := false;
    begin
        perform public.legends_upsert('{"qid": "Q2", "name": "Fake"}', 9);
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: anon ran the seed' using errcode = 'TF001'; end if;

    refused := false;
    begin
        perform public.legends_prune(array[]::text[]);
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: anon pruned the legends' using errcode = 'TF001'; end if;
end;
$$;
reset role;

set local role authenticated;
do $$
declare
    refused boolean := false;
begin
    begin
        delete from public.legends;
    exception when insufficient_privilege then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a signed-in user deleted legends' using errcode = 'TF001'; end if;
end;
$$;
reset role;

set local role service_role;
select public.legends_upsert('{"qid": "Q3", "name": "Seeded by the service role"}', 9);
reset role;

rollback;
