-- Ask the match: saved AI answers (backend only).
-- One answer per match, language and question; the backend treats a row whose
-- facts_hash no longer matches the match's facts as a miss and replaces it.
-- Safe to run more than once.

create table if not exists public.ai_answers (
    id bigint generated always as identity primary key,
    match_id bigint not null,
    lang text not null check (lang in ('en', 'bn')),
    question_hash text not null check (length(question_hash) = 64),
    question text not null check (length(question) between 1 and 200),
    answer text not null,
    answerable boolean not null,
    evidence jsonb not null default '[]'::jsonb,
    facts_hash text not null,
    provider text not null,
    model text not null,
    created_at timestamptz not null default now(),
    unique (match_id, lang, question_hash)
);

comment on table public.ai_answers is
    'Cached "Ask the match" answers. Written and read only by the backend (service role).';

-- Backend only: row-level security on and no policies, so anon and signed-in
-- clients can't read or write it.
alter table public.ai_answers enable row level security;
revoke all on table public.ai_answers from anon, authenticated;
