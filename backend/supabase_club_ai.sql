-- Ask about the club: confirmed Wikipedia pages per club and saved AI answers (backend only).
-- club_wiki_pages: one row per football-data.org team id. 'supported' rows hold the
-- verified English Wikipedia title (and any list articles); 'unsupported' rows mean no
-- page could be verified, and are re-checked after 30 days.
-- club_ai_answers: one answer per club, language, question and article revision; the
-- backend treats a row whose facts_hash no longer matches as a miss and replaces it.
-- Safe to run more than once.

create table if not exists public.club_wiki_pages (
    team_id bigint primary key,
    status text not null check (status in ('supported', 'unsupported')),
    title text,
    page_id bigint,
    description text,
    lists jsonb not null default '{}'::jsonb,
    checked_at timestamptz not null default now(),
    check (status = 'unsupported' or (title is not null and page_id is not null))
);

comment on table public.club_wiki_pages is
    'Verified English Wikipedia page per club for "Ask about the club". Backend only (service role).';

create table if not exists public.club_ai_answers (
    id bigint generated always as identity primary key,
    team_id bigint not null,
    lang text not null check (lang in ('en', 'bn')),
    question_hash text not null check (length(question_hash) = 64),
    revision_id bigint not null,
    question text not null check (length(question) between 1 and 200),
    answer text not null,
    answerable boolean not null,
    evidence jsonb not null default '[]'::jsonb,
    link_title text not null,
    facts_hash text not null,
    provider text not null,
    model text not null,
    created_at timestamptz not null default now(),
    unique (team_id, lang, question_hash, revision_id)
);

comment on table public.club_ai_answers is
    'Cached "Ask about the club" answers, per Wikipedia revision. Written and read only by the backend (service role).';

-- Backend only: row-level security on and no policies, so anon and signed-in
-- clients can't read or write them.
alter table public.club_wiki_pages enable row level security;
alter table public.club_ai_answers enable row level security;
revoke all on table public.club_wiki_pages from anon, authenticated;
revoke all on table public.club_ai_answers from anon, authenticated;
