-- FIFA-IQ: fan cards (supabase_fan_card.sql): private by default, and what fan_card finds and counts for each viewer.
-- Runs in CI (backend/tests/sql/run.sh). Rolled back; fails loudly with "TEST FAILED".

begin;

-- 1 is the fan, 2 another one, 3 looks at the cards.
create function pg_temp.u(n int) returns uuid language sql as $$ select ('fa000000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.u(n), 'fan' || n || '@example.invalid', jsonb_build_object('full_name', 'Fan ' || n, 'email', 'fan' || n || '@example.invalid', 'phone', '123')
from generate_series(1, 3) n;
insert into public.profiles (id) select pg_temp.u(n) from generate_series(1, 2) n;

insert into public.match_comments (id, external_match_id, user_id, body, author_name, parent_id) overriding system value values
    (-1, -7, pg_temp.u(1), 'one', 'a', null), (-2, -7, pg_temp.u(1), 'hidden', 'a', null), (-3, -7, pg_temp.u(2), 'hidden parent', 'b', null),
    (-4, -7, pg_temp.u(1), 'reply under it', 'a', -3), (-5, -7, pg_temp.u(1), 'liked', 'a', null);
update public.match_comments set hidden_at = now() where id in (-2, -3);
insert into public.comment_likes (comment_id, user_id) values (-5, pg_temp.u(2)), (-5, pg_temp.u(3)), (-2, pg_temp.u(3));

-- Four matches: better than the model, a tie, worse, and one the model has no grade for.
insert into public.league_picks (user_id, external_match_id, kickoff, competition_code, home_team, away_team, pick)
select pg_temp.u(1), -n, now() + interval '1 day', 'PD', 'H', 'A', 'home' from generate_series(1, 4) n;
insert into public.league_model_picks (external_match_id, kickoff, competition_code, home_team, away_team, win_prob_home, draw_prob, win_prob_away, pick, home_goals, away_goals, explanation, model)
select -n, now() + interval '1 day', 'PD', 'H', 'A', 40, 30, 30, 'home', 1, 0, 'x', 'x' from generate_series(1, 4) n;
update public.league_picks set graded_at = now(), points = case external_match_id when -1 then 3 when -2 then 1 else 0 end where user_id = pg_temp.u(1);
update public.league_model_picks set graded_at = now(), points = 1 where external_match_id between -3 and -1;

create function pg_temp.card(viewer int, from_comment bigint, moderator boolean default false) returns jsonb language sql as
$$ select public.fan_card(pg_temp.u(viewer), '2020-01-01', null, from_comment, moderator) $$;
create function pg_temp.counts(card jsonb) returns text language sql as
$$ select concat_ws(' ', card ->> 'comments', card ->> 'likes', coalesce(card -> 'top' ->> 'id', '-'), jsonb_path_query_array(card, '$.latest[*].id')) $$;
create function pg_temp.expect(ok boolean, what text) returns void language plpgsql as
$$ begin if ok is not true then raise exception 'TEST FAILED: %', what using errcode = 'TF001'; end if; end $$;

set local role service_role;
do $$
declare
    fan uuid := (select public_id from public.profiles where id = pg_temp.u(1));
    card jsonb := pg_temp.card(3, -1);
begin
    perform pg_temp.expect((select bool_and(card_public is null) and count(distinct public_id) = 2 from public.profiles where id in (pg_temp.u(1), pg_temp.u(2))),
        'a new profile should have a public id of its own and no public card');
    perform pg_temp.expect(card ->> 'user_id' = pg_temp.u(1)::text and card -> 'profile' ->> 'public_id' = fan::text, 'the wrong person');
    perform pg_temp.expect(public.fan_card(pg_temp.u(3), '2020-01-01', fan) = card, 'the public id should find the same card');
    perform pg_temp.expect(card::text not like '%example.invalid%' and not card -> 'user_metadata' ? 'phone', 'an email or phone number is in the answer');

    -- Counted as the viewer sees them: comments, likes, most liked, latest.
    perform pg_temp.expect(pg_temp.counts(card) = '2 2 -5 [-1, -5]', 'counts for a stranger: ' || pg_temp.counts(card));
    perform pg_temp.expect(pg_temp.counts(pg_temp.card(1, -1)) = '3 3 -5 [-1, -2, -5]', 'counts for the fan');
    perform pg_temp.expect(pg_temp.counts(pg_temp.card(2, -1)) = '3 2 -5 [-1, -4, -5]', 'counts for the author of the hidden parent');
    perform pg_temp.expect(pg_temp.counts(pg_temp.card(3, -2, true)) = '2 2 -5 [-1, -5]', 'counts for a moderator, from the hidden comment');

    -- Nothing at all for what a viewer can't see, as for what doesn't exist.
    perform pg_temp.expect(pg_temp.card(3, -2) is null, 'found by a hidden comment');
    perform pg_temp.expect(pg_temp.card(3, -4) is null, 'found by a reply under a hidden comment');
    perform pg_temp.expect(pg_temp.card(3, -99) is null, 'found by no comment');
    perform pg_temp.expect(public.fan_card(pg_temp.u(3), '2020-01-01', gen_random_uuid()) is null, 'found by an unknown id');
    perform pg_temp.expect(public.fan_card(pg_temp.u(3), '2020-01-01') is null, 'found by nothing');
    perform pg_temp.expect(public.fan_card(pg_temp.u(3), '2020-01-01', gen_random_uuid(), -1) is null, 'an unknown id should not fall back to the comment');

    perform pg_temp.expect(card -> 'versus_ai' = '{"matches": 3, "beaten": 1}', 'beat the AI: ' || (card ->> 'versus_ai'));
    perform pg_temp.expect(public.fan_card(pg_temp.u(3), now() + interval '2 days', fan) -> 'versus_ai' = '{"matches": 0, "beaten": 0}', 'beat the AI: another season');

    perform pg_temp.expect(card -> 'hidden' = 'false', 'not hidden yet');
    insert into public.hidden_profiles (user_id) values (pg_temp.u(1));
    perform pg_temp.expect(pg_temp.card(3, -1) -> 'hidden' = 'true', 'hidden');
end;
$$;

-- A signed-in browser can use neither the function nor the table, and can't make its card public itself.
set local role authenticated;
select set_config('request.jwt.claim.sub', pg_temp.u(1)::text, true);
do $$
declare
    attempt text;
begin
    foreach attempt in array array[
        'select public.fan_card(null, now())',
        'select 1 from public.hidden_profiles',
        'delete from public.hidden_profiles',
        'update public.profiles set card_public = true'
    ] loop
        begin
            execute attempt;
            raise exception 'TEST FAILED: a browser could run: %', attempt using errcode = 'TF001';
        exception when insufficient_privilege then null;
        end;
    end loop;
end;
$$;

-- Deleting the account takes the card and the hidden mark with it.
reset role;
delete from auth.users where id = pg_temp.u(1);
select pg_temp.expect(pg_temp.card(3, -1) is null and not exists (select 1 from public.hidden_profiles where user_id = pg_temp.u(1)), 'a deleted account left something');

rollback;
