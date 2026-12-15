-- FIFA-IQ: ai_answers (supabase_ai_answers.sql): one answer per match, language and question; backend only.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, evidence, facts_hash, provider, model)
values (77, 'en', repeat('a', 64), 'Who won?', 'Arsenal won 2–1.', true, '[{"id": "score", "label": "Final score"}]', 'f1', 'gemini', 'gemini-2.5-flash');

do $$
declare
    refused boolean;
begin
    refused := false;
    begin
        insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, facts_hash, provider, model)
        values (77, 'en', repeat('a', 64), 'Who won?', 'again', true, 'f1', 'gemini', 'm');
    exception when unique_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: two answers for the same match, language and question' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, facts_hash, provider, model)
        values (77, 'fr', repeat('b', 64), 'Qui?', 'x', true, 'f1', 'gemini', 'm');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: unsupported language accepted' using errcode = 'TF001'; end if;

    refused := false;
    begin
        insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, facts_hash, provider, model)
        values (77, 'en', repeat('c', 64), repeat('q', 201), 'x', true, 'f1', 'gemini', 'm');
    exception when check_violation then refused := true; end;
    if not refused then raise exception 'TEST FAILED: question over 200 characters accepted' using errcode = 'TF001'; end if;

    -- The same question in Bangla is a separate answer.
    insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, facts_hash, provider, model)
    values (77, 'bn', repeat('a', 64), 'কে জিতেছে?', 'আর্সেনাল', true, 'f1', 'gemini', 'm');
end;
$$;

-- Browsers (anon and signed-in users) can neither read nor write answers.
do $$
declare
    r text;
    refused boolean;
    seen bigint;
begin
    foreach r in array array['anon', 'authenticated'] loop
        execute format('set local role %I', r);
        perform set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-0000000000a1', true);
        begin
            select count(*) into seen from public.ai_answers;
            refused := seen = 0;
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: % can read ai_answers', r using errcode = 'TF001'; end if;

        refused := false;
        begin
            insert into public.ai_answers (match_id, lang, question_hash, question, answer, answerable, facts_hash, provider, model)
            values (78, 'en', repeat('d', 64), 'Q?', 'fake answer', true, 'f', 'x', 'y');
        exception when insufficient_privilege then refused := true; end;
        if not refused then raise exception 'TEST FAILED: % can write ai_answers', r using errcode = 'TF001'; end if;
        execute 'reset role';
    end loop;
end;
$$;

rollback;
