-- FIFA-IQ: club_wiki_pages and club_ai_answers (supabase_club_ai.sql): backend only.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

insert into public.club_wiki_pages (team_id, status, title, page_id, description, lists)
values (81, 'supported', 'FC Barcelona', 68187, 'Association football club in Spain', '{"records": "List of FC Barcelona records and statistics"}');
insert into public.club_wiki_pages (team_id, status) values (9999, 'unsupported');

insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, evidence, link_title, facts_hash, provider, model)
values (81, 'en', repeat('a', 64), 100, 'Who are the legends?', 'Messi.', true, '[{"id": "sec:History#1", "label": "Wikipedia: History"}]', 'FC Barcelona', 'f1', 'gemini', 'm');

do $$
declare
    refused boolean;
begin
    refused := false;
    begin
        insert into public.club_wiki_pages (team_id, status) values (82, 'supported');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: a supported club without a title' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.club_wiki_pages (team_id, status) values (83, 'maybe');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: unknown mapping status accepted' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, link_title, facts_hash, provider, model)
        values (81, 'en', repeat('a', 64), 100, 'Who are the legends?', 'again', true, 'FC Barcelona', 'f1', 'gemini', 'm');
    exception when unique_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: two answers for the same club, language, question and revision' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, link_title, facts_hash, provider, model)
        values (81, 'fr', repeat('b', 64), 100, 'Qui?', 'x', true, 'FC Barcelona', 'f1', 'gemini', 'm');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: unsupported language accepted' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, link_title, facts_hash, provider, model)
        values (81, 'en', repeat('c', 64), 100, repeat('q', 201), 'x', true, 'FC Barcelona', 'f1', 'gemini', 'm');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: question over 200 characters accepted' using errcode = 'TF001'; end if;

    -- A new article revision is a separate answer.
    insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, link_title, facts_hash, provider, model)
    values (81, 'en', repeat('a', 64), 101, 'Who are the legends?', 'Messi and Cruyff.', true, 'FC Barcelona', 'f2', 'gemini', 'm');
end;
$$;

-- Browsers (anon and signed-in users) can neither read nor write either table.
do $$
declare
    r text;
    t text;
    refused boolean;
    seen bigint;
begin
    foreach r in array array['anon', 'authenticated'] loop
        execute format('set local role %I', r);
        perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
        foreach t in array array['club_wiki_pages', 'club_ai_answers'] loop
            begin
                execute format('select count(*) from public.%I', t) into seen;
                refused := seen = 0;
            exception when insufficient_privilege then refused := true; end;
            if not refused then raise exception 'TEST FAILED: % can read %', r, t using errcode = 'TF001'; end if;
        end loop;

        refused := false;
        begin
            insert into public.club_wiki_pages (team_id, status, title, page_id) values (86, 'supported', 'Fake page', 1);
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: % can write club_wiki_pages', r using errcode = 'TF001'; end if;

        refused := false;
        begin
            insert into public.club_ai_answers (team_id, lang, question_hash, revision_id, question, answer, answerable, link_title, facts_hash, provider, model)
            values (86, 'en', repeat('d', 64), 1, 'Q?', 'fake answer', true, 'X', 'f', 'x', 'y');
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: % can write club_ai_answers', r using errcode = 'TF001'; end if;
        execute 'reset role';
    end loop;
end;
$$;

rollback;
