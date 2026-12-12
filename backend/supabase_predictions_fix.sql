-- FIFA-IQ: saved predictions never overwrite each other
-- Run in the Supabase SQL editor after supabase_predictions_grading.sql. Safe to re-run; deletes nothing.
--
-- Before this, every save for a team pairing reused one match row, so a second
-- prediction for the same two teams (another fixture, or a manual one) replaced
-- the first. Now a prediction for a real fixture gets one match row per fixture,
-- keyed on its football-data.org id, and a manual prediction gets a new row.

alter table public.matches
    add column if not exists external_match_id bigint;

-- One match row per real fixture. NULLs (manual predictions) are distinct, so they
-- can repeat; a plain (not partial) index lets the backend upsert ON CONFLICT on it.
create unique index if not exists idx_matches_external_match_id_unique
    on public.matches (external_match_id);

-- One prediction per user per real fixture. Skipped (with a notice) if older data
-- already holds duplicates, so this script never fails or deletes anything.
do $$
begin
    if exists (
        select 1
        from public.predictions
        where external_match_id is not null
        group by user_id, external_match_id
        having count(*) > 1
    ) then
        raise notice 'idx_predictions_user_external_unique not created: duplicate (user_id, external_match_id) rows exist.';
    else
        create unique index if not exists idx_predictions_user_external_unique
            on public.predictions (user_id, external_match_id);
    end if;
end $$;
