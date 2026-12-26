-- FIFA-IQ: Community, one reaction per person and message
-- Run in the Supabase SQL editor after supabase_community.sql. Safe to re-run, and so are the older files after it.
--
-- Where someone gave a message several reactions, only their newest stays. From then on the database refuses a second one,
-- also when two arrive at the same moment; the backend replaces the first one instead. The old key (message, person and
-- emoji) stays, so that a backend from before this file can still save first reactions.

do $$
begin
    lock table public.chat_reactions in share row exclusive mode; -- none may arrive between the two steps
    delete from public.chat_reactions old using public.chat_reactions newer
    where newer.message_id = old.message_id and newer.user_id = old.user_id
      and (newer.created_at, newer.emoji) > (old.created_at, old.emoji); -- the emoji decides if both have the same time
    create unique index if not exists chat_reactions_one_each on public.chat_reactions (message_id, user_id);
end;
$$;
