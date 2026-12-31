# Deploying FIFA-IQ

Backend on **Render** (free web service), frontend on **Vercel** (free). The database and sign-in stay on Supabase. Before you start, apply the SQL files in README order to your Supabase project.

## 1. Backend on Render

New → **Web Service**, connect the GitHub repo, then:

| Setting | Value |
|---|---|
| Root Directory | `backend` |
| Runtime | Python 3 |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Health Check Path | `/health` |
| Instance Type | Free |

Keep it to **one worker**: don't add `--workers`, and don't set `WEB_CONCURRENCY` above 1. Background jobs and rate limits are per process.

### Environment variables (Render → Environment)

🔒 = secret: paste it only into Render, never into the repo or the frontend.

| Name | Needed | Notes |
|---|---|---|
| `PYTHON_VERSION` | yes | `3.14.10` (matches CI; Render needs the full version) |
| `SUPABASE_URL` | yes | `https://<project>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` 🔒 | yes | Server only. `SUPABASE_KEY` is the older name for it. |
| `FOOTBALL_DATA_API_KEY` 🔒 | yes | football-data.org |
| `ALLOWED_ORIGINS` | yes | Your Vercel URL, e.g. `https://fifa-iq.vercel.app` (comma-separated; no trailing slash). Unset = `http://localhost:5173,http://localhost:3000`. `CORS_ORIGINS` (older name) is still read. |
| `AI_PROVIDER` | for Ask | `gemini` (default) or `anthropic` |
| `GEMINI_API_KEY` 🔒 | for Ask | Google AI Studio |
| `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS` | optional | Defaults in README |
| `ANTHROPIC_API_KEY` 🔒, `ANTHROPIC_MODEL` | optional | Only with `AI_PROVIDER=anthropic` |
| `HIGHLIGHTLY_API_KEY` 🔒 | optional | Goal scorers, cards, line-ups |
| `HIGHLIGHTLY_DAILY_RESERVE` | optional | Default 5 |
| `API_FOOTBALL_KEY` 🔒 | optional | The fastest goals, scorers and red cards in notifications (api-football.com). Without it goals come some minutes later and without a name, and there are no red cards |
| `THESPORTSDB_API_KEY` 🔒 | optional | Default: the public free key |
| `FEATURED_TEAM_ID` | optional | Default 81 (FC Barcelona) |
| `PREDICTION_MODEL` | optional | Default `dl` (dl-2.0). `dl-1.0` brings back the model before it: the code stays the same, Render only restarts the service with the new setting. `baseline` switches off the DL model |
| `FOOTBALL_DATA_RATE_LIMIT` | optional | Default 9 a minute |
| `FOOTBALL_WARMUP`, `FOOTBALL_WARMUP_INTERVAL_SECONDS`, `FOOTBALL_WARMUP_SPACING_SECONDS` | optional | Cache warm-up (on by default) |
| `NOTIFIER`, `NOTIFIER_INTERVAL_SECONDS`, `NOTIFIER_SPACING_SECONDS`, `NOTIFIER_START_DELAY_SECONDS`, `NOTIFIER_INTL_URL` | optional | Notifications job (on by default) |
| `PHOTO_LINKS` | optional | Hourly photo job (on by default); 0 pauses it. See "Profile photos" |
| `VAPID_PRIVATE_KEY` 🔒, `VAPID_SUBJECT` | for phone notifications | Both or none. Made by a command: see "Notifications on phones and computers" |
| `BREVO_API_KEY` 🔒 | for the weekly email | An API key of Brevo, not the SMTP key. Without it nothing of the weekly email is shown or sent. See "Weekly email" |
| `MEMORY_LOG_INTERVAL_SECONDS` | optional | Default 600: logs `Memory: rss … MB` every 10 minutes; 0 turns it off |
| `DEMO_MODE`, `DEMO_SUPABASE_URL`, `DEMO_SUPABASE_SERVICE_ROLE_KEY` 🔒 | no | Frozen demo snapshot only. Leave unset in production. |

`PORT` is set by Render. The model weights (`app/ml/artifacts/`) and the data (`app/ml/data/`: results, goalscorers and shootouts) are in the repo and load from paths relative to the code. The model loads in the background a few seconds after the start, and `/health` answers meanwhile. The log then says `Prediction model: dl-2.0`; if its files can't be used it says why, and `dl-1.0` serves.

Check it: `https://<service>.onrender.com/health` returns `{"status":"ok"}`.

Memory: the free instance restarts the service above 512 MB. Watch it in the Render logs (`Memory: rss … MB, peak … MB` every 10 minutes), or signed in as an admin at `GET /health/memory`, which returns `rss` and `peak` in MB and the API payloads held in memory (`cache_entries`, `cache_mb`).

Outbound data: the free plan includes 5 GB a month. Once an hour the logs say what the server sent out by itself in that hour, with the five biggest parts in MB: `Sent out in the last hour: 0.95 MB (most: supabase notifier_state 0.36, …)`. Answers to visitors aren't in it, nor what each new connection adds (about 2 KB). About 1 MB is normal for an hour without a match, and 3 MB while many are live. The first hour after a start is more, up to 12 MB if the past seasons for the club ratings have to be loaded again.

## 2. Frontend on Vercel

New Project → import the repo → **Root Directory `frontend`**. Build settings come from `frontend/vercel.json`: Vite, `npm run build`, output `dist`. That file also:

- sends every app route (e.g. `/teams/81`) to `index.html`, so refreshing any page works;
- serves `index.html`, `sw.js`, the manifest and icons with `Cache-Control: no-cache`, so a new deploy is picked up (the app then shows "New version available");
- caches the hashed files in `/assets/` for a year (`immutable`).

### Environment variables (Vercel → Settings → Environment Variables)

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Supabase **anon / publishable** key. This is public by design; never the service role key. |
| `VITE_API_BASE_URL` | `https://<service>.onrender.com/api/v1` |
| `VITE_HOME_CAROUSEL_STYLE` | optional: `slide` for the old carousel |

`VITE_` values are built into the public JavaScript, so none of them may be a secret. The frontend never uses the Gemini, Anthropic, football-data or service role keys.

## 3. Supabase settings

### Redirect URLs

Authentication → URL Configuration:

- **Site URL**: your Vercel URL.
- **Redirect URLs**: add `https://<your-vercel-domain>/**`. The app sends people back to `/welcome` (Google), `/login` (email confirmation) and `/reset-password` (password reset).

Google sign-in needs no change in Google Cloud: its redirect URI is Supabase's callback, not Vercel. Vercel preview deployments have their own URLs. Add them to Redirect URLs (and `ALLOWED_ORIGINS`) only if you want sign-in to work on previews.

### Custom SMTP (email sending)

Sign-up confirmation and password reset both send email. Supabase's built-in email service is for testing only: it delivers only to members of your Supabase organization, about 2 emails an hour. For real users, connect an SMTP provider under Authentication → Emails → SMTP Settings. Any provider works; this example uses Brevo:

| Setting | Value |
|---|---|
| Sender email | An address you have verified with the provider |
| Sender name | `FIFA-IQ` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | The SMTP login shown on Brevo's SMTP page |
| Password 🔒 | A Brevo **SMTP key** (not an API key, and not your account password) |

Paste the login and key only into Supabase, never into the repo, Render or Vercel.

With custom SMTP on, Supabase starts at 30 emails an hour. Change this under Authentication → Rate Limits, and stay within your provider's own limit.

To test it, ask for a password reset for an account whose address isn't in your Supabase organization, and check that the email arrives (look in Spam too).

### Confirm email

Authentication → Sign In / Providers → Email → **Confirm email**.

- **Turn it on after custom SMTP works.** Without working email, new users never get their link and can't sign in.
- **On:** new users must open the link in the email before they can sign in. The link signs them in and opens the app.
- **Off:** new users go straight to their dashboard, and nobody checks that the address is theirs.

Google sign-in works the same either way.

### Realtime (live notifications and comments)

`backend/supabase_notifications.sql` adds the `notifications` table to Supabase's `supabase_realtime` publication, so new notifications appear at once. **On a project set up before live toasts were added, run the file again**; it is safe to re-run. Row-level security still applies: each user receives only their own rows.

`backend/supabase_match_comments.sql` does the same for `match_comments`, so new comments, replies and like counts appear on open scorecards. Signed-in users receive every comment except hidden ones.

To check, run this in the SQL editor. It should return two rows, `match_comments` and `notifications`:

```sql
select tablename from pg_publication_tables
where pubname = 'supabase_realtime' and tablename in ('match_comments', 'notifications')
order by tablename;
```

Without it, notifications still arrive, up to a minute later, and other people's comments appear when the page is opened again or its tab is shown again.

### Match comments

Run `backend/supabase_match_comments.sql`, then `backend/supabase_comment_moderation.sql`, then `backend/supabase_comment_replies.sql`, **before** deploying the backend. Without the second and third files the backend can't read comments, and the comments section shows an error; the rest of the site keeps working. All three are safe to re-run. `backend/supabase_comment_privacy.sql` comes after all other files (see below).

To check that reported comments get hidden, run this in the SQL editor. It should return `hidden_at column`, `hiding policy` and `reports trigger`:

```sql
select 'hidden_at column' as found from information_schema.columns
where table_schema = 'public' and table_name = 'match_comments' and column_name = 'hidden_at'
union all
select 'hiding policy' from pg_policies
where tablename = 'match_comments' and policyname = 'match_comments_hide_reported' and permissive = 'RESTRICTIVE'
union all
select 'reports trigger' from pg_trigger
where tgrelid = 'public.comment_reports'::regclass and tgname = 'comment_reports_hide' and tgenabled <> 'D';
```

To check that replies are ready, run this. Every row should say `OK`:

```sql
select case when count(*) = 3 then 'OK' else 'MISSING' end as result, 'reply columns (3)' as what
from information_schema.columns
where table_schema = 'public' and table_name = 'match_comments' and column_name in ('parent_id', 'reply_to_id', 'reply_count')
union all
select case when count(*) = 2 then 'OK' else 'MISSING' end, 'reply triggers (2)'
from pg_trigger
where tgrelid = 'public.match_comments'::regclass and tgenabled <> 'D'
  and tgname in ('match_comments_check_reply', 'match_comments_count_replies')
union all
select case when count(*) = 2 then 'OK' else 'MISSING' end, 'reply indexes (2)'
from pg_indexes
where schemaname = 'public' and indexname in ('idx_match_comments_replies', 'idx_match_comments_reply_to');
```

A comment or reply is hidden at its third report; a hidden comment's replies are hidden with it. Someone who already has the scorecard open keeps seeing it until the comments load again (a refresh, or returning to the tab); in the same way, a comment an admin keeps comes back at the next load. Hidden comments wait in the "Reported comments" panel on `/admin` and `/moderation`.

### Moderation log and mutes

Run `backend/supabase_moderation_log.sql` after the three files above, **before** deploying a backend that uses it. Without it, admins can't remove or keep comments: nothing happens unlogged. It is safe to re-run. Only the backend can read or change its two tables.

To check it, run this. Every row should say `OK`:

```sql
select case when count(*) = 2 then 'OK' else 'MISSING' end as result, 'tables with row-level security (2)' as what
from pg_class
where relnamespace = 'public'::regnamespace and relname in ('moderation_log', 'user_mutes') and relrowsecurity
union all
select case when count(*) = 1 then 'OK' else 'MISSING' end, 'log trigger (1)'
from pg_trigger
where tgname = 'moderation_log_forget_text' and tgenabled <> 'D'
union all
select case when count(*) = 2 then 'OK' else 'WRONG' end, 'closed to browsers (2)'
from pg_class
where relnamespace = 'public'::regnamespace and relname in ('moderation_log', 'user_mutes')
  and not has_table_privilege('anon', oid, 'select, insert, update, delete')
  and not has_table_privilege('authenticated', oid, 'select, insert, update, delete')
union all
select case when count(*) = 2 then 'OK' else 'WRONG' end, 'open to the backend (2)'
from pg_class
where relnamespace = 'public'::regnamespace and relname in ('moderation_log', 'user_mutes')
  and has_table_privilege('service_role', oid, 'select') and has_table_privilege('service_role', oid, 'insert')
  and has_table_privilege('service_role', oid, 'update') and has_table_privilege('service_role', oid, 'delete');
```

- **The log** has every comment removed or kept, every mute, changed mute and early end, every hidden or shown profile, every role change and every announcement. The action isn't done if the log can't be written. It is never cleaned up by itself; `/admin` shows the latest 200 entries. When someone deletes their account, their name and the text of their comments go from the log.
- **Mutes** end by themselves; there is no job to run. The row of an ended mute stays in `user_mutes` until the person is muted again or deletes their account, and does nothing.

### Comment privacy

Run `backend/supabase_comment_privacy.sql` after `backend/supabase_browser_access.sql`, **before** deploying a backend that uses it. It is safe to re-run, and so are the older comment files after it: they don't undo it. Signed-in browsers can then read only the comment columns the app shows, directly and in live updates: not `user_id`, `hidden_at` or `reply_to_id`. Hiding a comment also hides its replies there, and its author gets no live update about it.

To check it, run this. Every row should say `OK`:

```sql
select case when string_agg(attname, ', ' order by attname) =
    'author_avatar, author_club_id, author_name, body, created_at, edited_at, external_match_id, fan_team_id, id, like_count, parent_id, reply_count'
    then 'OK' else 'WRONG' end as result,
    'columns a signed-in user can read: ' || coalesce(string_agg(attname, ', ' order by attname), 'none') as what
from pg_attribute
where attrelid = 'public.match_comments'::regclass and attnum > 0 and not attisdropped
  and has_column_privilege('authenticated', attrelid, attnum, 'select')
union all
select case when has_any_column_privilege('anon', 'public.match_comments', 'select, insert, update')
              or has_any_column_privilege('authenticated', 'public.match_comments', 'insert, update')
              or has_table_privilege('authenticated', 'public.match_comments', 'delete')
    then 'WRONG' else 'OK' end, 'visitors read nothing, users write nothing'
union all
select case when relrowsecurity then 'OK' else 'WRONG' end, 'row-level security is on'
from pg_class where oid = 'public.match_comments'::regclass
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'policy hides replies of hidden comments'
from pg_policies
where schemaname = 'public' and tablename = 'match_comments' and policyname = 'match_comments_hide_reported'
  and permissive = 'RESTRICTIVE' and qual like '%comment_visible%'
union all
select case when count(*) = 2 then 'OK' else 'WRONG' end, 'no other policies on the table (2 expected, found ' || count(*) || ')'
from pg_policies where schemaname = 'public' and tablename = 'match_comments'
union all
select case when count(*) = 0 then 'OK' else 'WRONG' end, 'comments with a wrong reply count: ' || count(*)
from public.match_comments c
where c.reply_count <> (select count(*) from public.match_comments r where r.parent_id = c.id)
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'table is still in Realtime'
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'match_comments';
```

### Deleted notifications

Run `backend/supabase_notifications_dismissed.sql` after `backend/supabase_comment_privacy.sql`, **before** deploying a backend that uses it: without it, the bell and the notifications page can't load. It is safe to re-run, and so are `backend/supabase_notifications.sql` and `backend/supabase_security_policies.sql` after it: they don't give browsers write access back.

A deleted notification stays in the table with `dismissed_at` set, is never shown again, and is removed 60 days after it was sent.

To check it, run this. Every row should say `OK`:

```sql
select case when count(*) = 1 then 'OK' else 'WRONG' end as result, 'column dismissed_at is there' as what
from information_schema.columns
where table_schema = 'public' and table_name = 'notifications' and column_name = 'dismissed_at'
  and data_type = 'timestamp with time zone' and is_nullable = 'YES'
union all
select case when has_any_column_privilege(r, 'public.notifications', 'insert, update')
              or has_table_privilege(r, 'public.notifications', 'delete, truncate')
    then 'WRONG' else 'OK' end, 'browsers can''t write, change or delete: ' || r
from unnest(array['anon', 'authenticated']) r
union all
select case when relrowsecurity then 'OK' else 'WRONG' end, 'row-level security is on'
from pg_class where oid = 'public.notifications'::regclass
union all
select case when count(*) = 1 and bool_and(policyname = 'notifications_select_own' and cmd = 'SELECT' and roles = '{authenticated}' and qual like '%auth.uid()%user_id%')
    then 'OK' else 'WRONG' end, 'only policy: read your own. Found: ' || coalesce(string_agg(policyname, ', '), 'none')
from pg_policies where schemaname = 'public' and tablename = 'notifications'
union all
select case when has_table_privilege('authenticated', 'public.notifications', 'select') and exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications')
    then 'OK' else 'WRONG' end, 'live notifications still work (readable, and in Realtime)'
union all
select case when bool_and(has_table_privilege('service_role', 'public.notifications', p)) then 'OK' else 'WRONG' end,
    'the backend can still read, add, change and delete'
from unnest(array['select', 'insert', 'update', 'delete']) p;
```

### The author's club on comments

Run `backend/supabase_comment_club.sql` after `backend/supabase_notifications_dismissed.sql`, **before** deploying a backend that uses it: without it, nobody can post a comment. It is safe to re-run, and so are `backend/supabase_match_comments.sql` and `backend/supabase_comment_privacy.sql` after it: they don't close the new column. The check query in "Comment privacy" above expects this file too.

Each comment keeps the football-data.org id of its author's favourite club. Only the id: never a name or an image link from the user's account. Older comments get it when their author changes their club, name or photo.

To check it, run this. Every row should say `OK`:

```sql
select case when count(*) = 1 then 'OK' else 'WRONG' end as result, 'column author_club_id is there' as what
from information_schema.columns
where table_schema = 'public' and table_name = 'match_comments' and column_name = 'author_club_id'
  and data_type = 'bigint' and is_nullable = 'YES'
union all
select case when string_agg(attname, ', ' order by attname) =
    'author_avatar, author_club_id, author_name, body, created_at, edited_at, external_match_id, fan_team_id, id, like_count, parent_id, reply_count'
    then 'OK' else 'WRONG' end,
    'columns a signed-in user can read: ' || coalesce(string_agg(attname, ', ' order by attname), 'none')
from pg_attribute
where attrelid = 'public.match_comments'::regclass and attnum > 0 and not attisdropped
  and has_column_privilege('authenticated', attrelid, attnum, 'select')
union all
select case when has_any_column_privilege('anon', 'public.match_comments', 'select, insert, update')
              or has_any_column_privilege('authenticated', 'public.match_comments', 'insert, update')
              or has_table_privilege('authenticated', 'public.match_comments', 'delete')
    then 'WRONG' else 'OK' end, 'visitors read nothing, users write nothing'
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'the backend can read and write it'
from pg_attribute
where attrelid = 'public.match_comments'::regclass and attname = 'author_club_id' and not attisdropped
  and has_column_privilege('service_role', attrelid, attnum, 'select')
  and has_column_privilege('service_role', attrelid, attnum, 'insert')
  and has_column_privilege('service_role', attrelid, attnum, 'update')
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'comments are still in Realtime'
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'match_comments';
```

### Fan cards

Run `backend/supabase_fan_card.sql` after `backend/supabase_comment_club.sql`, **before** deploying a backend that uses it: without it, the profile page doesn't load and the leaderboard hides all names. It is safe to re-run, and so are the older files after it.

Moderators hide profiles with the table `hidden_profiles` from this file; that needs no other SQL.

Every fan card is public to signed-in users. The file also adds the column `profiles.card_public`, for a choice between public and private that the app doesn't have: nothing reads it. `profiles.public_id` is what the app uses instead of the user id.

To check it, run this. Every row should say `OK`:

```sql
select case when count(*) = 2 then 'OK' else 'WRONG' end as result, 'columns public_id and card_public are there' as what
from pg_attribute
where attrelid = 'public.profiles'::regclass and not attisdropped
  and ((attname = 'public_id' and atttypid = 'uuid'::regtype and attnotnull) or (attname = 'card_public' and atttypid = 'boolean'::regtype))
union all
select case when count(*) = 0 then 'OK' else 'WRONG' end, 'accounts without a profile row: ' || count(*)
from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'each public id is unique'
from pg_indexes where schemaname = 'public' and indexname = 'idx_profiles_public_id' and indexdef ilike 'create unique%'
union all
select case when has_any_column_privilege('anon', 'public.profiles', 'insert, update')
              or has_any_column_privilege('authenticated', 'public.profiles', 'insert, update')
              or (select count(*) from pg_policies where schemaname = 'public' and tablename = 'profiles') <> 1
    then 'WRONG' else 'OK' end, 'people read only their own profile row and write nothing'
union all
select case when count(*) = 1 and bool_and(c.relrowsecurity
              and not has_table_privilege('anon', c.oid, 'select, insert, update, delete')
              and not has_table_privilege('authenticated', c.oid, 'select, insert, update, delete')
              and has_table_privilege('service_role', c.oid, 'select'))
    then 'OK' else 'WRONG' end, 'hidden_profiles is for the backend only'
from pg_class c where c.oid = to_regclass('public.hidden_profiles')
union all
select case when count(*) = 1 and bool_and(has_function_privilege('service_role', p.oid, 'execute')
              and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    then 'OK' else 'WRONG' end, 'fan_card is for the backend only'
from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fan_card';
```

### Community (chat rooms)

Run `backend/supabase_community.sql` after `backend/supabase_fan_card.sql`, then `backend/supabase_community_one_reaction.sql`, `backend/supabase_community_emoji_unread.sql`, `backend/supabase_community_talking_mentions.sql` and `backend/supabase_community_match_rooms.sql` (it ends with its own check: every row should say `OK`). All are safe to re-run, and so are the older files after them. Run a new one before the backend that uses it is deployed: the backend from before works with it too.

Browsers can't use its tables. New messages reach them through private Realtime channels, one per room, which only the backend can send to. The policy `chat_listen` on `realtime.messages` decides who may listen:

| Who can see Community | General and match rooms | Club rooms | A closed room |
|---|---|---|---|
| `admins` (at the start) | admins | admins | nobody |
| `moderators` | moderators and admins | moderators and admins | nobody |
| `everyone` | any signed-in user | members, moderators and admins | nobody |

Realtime asks the policy when a browser joins a channel and when its sign-in is renewed, which can be an hour later (Authentication → Sessions, access token expiry). So the database also moves a room to a new channel, at once, when someone leaves it or deletes their account, when it is closed, and when who can see Community changes (then all rooms). The backend does the same when an admin removes a moderator on `/admin`; a role removed with SQL counts for listening only when the sign-in is renewed. On the old channel it sends one last event, `moved`, without the new name: open pages then ask the backend for the room again. After that the old channel is silent. The backend sends the same event when a room becomes read-only or opens again; the room then keeps its channel. Leave "Allow public access" in the Realtime settings on: notifications and comments use public channels, and the policies on their tables protect them.

**Who can see it** is set in the "Community" panel on `/admin`. Each change is in the moderation log. Opening it to everyone also invites everyone with a favourite club to its room, once, in the background: about 100 people every 2 to 3 seconds. "Community invitations" under "Background jobs" says when it is done; if it stopped halfway, it goes on by itself within about 10 minutes, or a minute after a restart.

**The clean-up** needs no setting. "Community clean-up" under "Background jobs" on `/admin` shows its last run; "Not run yet" is normal in the first minute after the first deploy.

**Match rooms** need no setting. Once a minute the backend compares them with the football data: "Match rooms" under "Background jobs" shows how many are open. It asks football-data.org for the matches from yesterday to tomorrow, the same list as the notifications, so most answers come from the cache: every minute from 15 minutes before a kick-off until the end, else every half hour. A match that isn't in that list is asked for by itself, every 6 hours, or every 10 minutes when it should be on. That is at most 3 of the 10 requests a minute, usually less than 1, and none without a match room.

**Live messages** need no setting. To see them in the Render log, search for `Community:`. `Community: sent live to 1 room(s): update. Realtime answered 202` is one that was sent; a warning says why one wasn't. Supabase also answers 202 when it drops a private message, so the log alone doesn't prove that it arrived: open the same room in two browsers. Each should say "Live" under the room's name, and a message from one should show in the other within about 2 seconds.

To check the database, run this. Every row should say `OK`; "who can see Community" says `CHANGED` once an admin has opened it to more people:

```sql
with chat as (
    select c.oid, c.relname, c.relrowsecurity from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname in
        ('chat_settings', 'chat_rooms', 'chat_members', 'chat_messages', 'chat_reactions', 'chat_reports', 'chat_invites', 'chat_requests', 'chat_reads',
         'chat_alerts', 'chat_mentions', 'chat_match_invites')
)
select case when count(*) = 12 and bool_and(relrowsecurity) then 'OK' else 'WRONG' end as result, 'tables with row-level security (12): ' || count(*) as what
from chat
union all
select case when count(*) = 12 and not bool_or(has_table_privilege(r, oid, 'select, insert, update, delete, truncate')) then 'OK' else 'WRONG' end, 'closed to browsers: ' || r
from chat, unnest(array['anon', 'authenticated']) r group by r
union all
select case when count(*) = 12 and bool_and(has_table_privilege('service_role', oid, 'select') and has_table_privilege('service_role', oid, 'insert')
              and has_table_privilege('service_role', oid, 'update') and has_table_privilege('service_role', oid, 'delete')) then 'OK' else 'WRONG' end, 'open to the backend'
from chat
union all
select case when count(*) = 16 and bool_and(has_function_privilege('service_role', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')
              and not has_function_privilege('authenticated', oid, 'execute')) then 'OK' else 'WRONG' end, 'functions for the backend only (16): ' || count(*)
from pg_proc where pronamespace = 'public'::regnamespace and proname in ('chat_move_channels', 'chat_room_list', 'chat_page', 'chat_club_fans', 'chat_clean_up', 'chat_unread', 'chat_mark_read',
    'chat_talking', 'chat_writers', 'chat_mentioned', 'chat_post_mentioning', 'chat_match_question', 'chat_match_answer', 'chat_match_create', 'chat_match_delete', 'chat_match_numbers')
union all
select case when count(*) = 13 then 'OK' else 'WRONG' end, 'rules (13 triggers): ' || count(*)
from pg_trigger where tgenabled <> 'D' and tgname in ('chat_members_check', 'chat_reactions_refuse_own', 'chat_reports_refuse_own', 'chat_reports_hide',
    'chat_members_left', 'chat_members_joined', 'chat_rooms_closed', 'chat_settings_changed', 'chat_mentions_gone', 'chat_mentions_hidden',
    'chat_match_opened', 'chat_match_changed', 'chat_match_deleted')
union all
select case when count(*) = 3 then 'OK' else 'WRONG' end, 'switches for talking, typing and mentions (3): ' || count(*)
from information_schema.columns where table_schema = 'public' and table_name = 'chat_settings' and column_name in ('talking', 'typing', 'mentions')
union all
select case when count(*) = 1 and bool_and(cmd = 'SELECT' and roles = '{authenticated}' and qual like '%broadcast%' and qual like '%chat_can_listen%') then 'OK' else 'WRONG' end,
    'the only policy on private channels: listen where allowed. Found: ' || coalesce(string_agg(policyname, ', '), 'none')
from pg_policies where schemaname = 'realtime' and tablename = 'messages'
union all
select case when (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass)
              and has_function_privilege('authenticated', 'private.chat_can_listen(text)', 'execute') then 'OK' else 'WRONG' end, 'private channels ask that policy'
union all
select case when count(*) = 2 then 'OK' else 'WRONG' end, 'moderation log columns (2): ' || count(*)
from information_schema.columns where table_schema = 'public' and table_name = 'moderation_log' and column_name in ('chat_message_id', 'room_name')
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'one reaction per person and message'
from pg_index where indexrelid = to_regclass('public.chat_reactions_one_each') and indisunique and indisvalid and indpred is null
    and pg_get_indexdef(indexrelid) like '%(message_id, user_id)'
union all
select case when count(*) = 1 then 'OK' else 'WRONG' end, 'any emoji as a reaction'
from pg_constraint where conrelid = 'public.chat_reactions'::regclass and conname = 'chat_reactions_emoji_check' and pg_get_constraintdef(oid) like '%octet_length%'
union all
select case when count(*) = 0 then 'OK' else 'WRONG' end, 'members without a starting point for unread messages: ' || count(*)
from public.chat_members m where not exists (select 1 from public.chat_reads d where d.room_id = m.room_id and d.user_id = m.user_id)
union all
select case when (select count(*) from public.chat_rooms where kind = 'general') = 1 then 'OK' else 'WRONG' end, 'one General room'
union all
select case when string_agg(visible_to, '') = 'admins' then 'OK' else 'CHANGED' end, 'who can see Community (admins at the start): ' || coalesce(string_agg(visible_to, ''), 'nobody')
from public.chat_settings
union all
select case when string_agg(tablename, ', ' order by tablename) = 'match_comments, notifications' then 'OK' else 'WRONG' end,
    'live tables: only comments and notifications, as before. Found: ' || coalesce(string_agg(tablename, ', ' order by tablename), 'none')
from pg_publication_tables where pubname = 'supabase_realtime';
```

### Goals, countdowns and "Notify me" matches

Run `backend/supabase_live_alerts.sql` after `backend/supabase_community_match_rooms.sql`, **before** deploying a backend that uses it. The backend from before works with it too, and the new one also starts without it, only without these alerts. It is safe to re-run, and so are the older files after it. It ends with its own check: every row should say `OK`.

Then look at `/admin`, "Background jobs", "Live watcher": it says when it last looked, how many matches are live, how many goals it sent in the last 24 hours, and what is wrong if something is. "Not set up" means that the SQL is missing. Between matches the last look can be 5 minutes ago. It has no setting of its own: `NOTIFIER=0` stops it together with the notifier. To stop only goals and countdowns, use the switch there; no deployment is needed.

It needs the server to be awake (section 5), and adds at most one request a minute to the football API's limit of 10.

### Notifications on phones and computers

Run `backend/supabase_push.sql` after `backend/supabase_live_alerts.sql`, **before** deploying a backend that uses it. The backend from before works with it too, and the new one also starts without it, only without these notifications. It is safe to re-run, and so are the older files after it. It ends with its own check: every row should say `OK`.

Then make the two keys, once, on your own computer:

```bash
cd backend && venv/bin/python -m scripts.make_push_keys
```

It prints two lines. Fill both in on Render, under Environment, and save; Render starts the service again:

| Name | Value |
|---|---|
| `VAPID_PRIVATE_KEY` 🔒 | The first line, after the `=`. It proves to the push services that a notification comes from this site. Paste it only into Render. |
| `VAPID_SUBJECT` | The second line, after the `=`: the address of the site, `https://…`. The push services can use it to contact you, so `mailto:` and an email address works too, but that address goes to them. |

**Check it:** `/admin`, "Phone notifications", no longer says "Not ready". Then turn on "Notifications on this device" in the notification settings and press "Send a test".

- **Without the keys** nothing is sent, everything else works, and the setting says that phone notifications aren't ready.
- **With new keys** every device has to sign up again. That happens by itself the next time its person opens the site; until then it gets nothing. So keep the same keys unless the private one got out.
- **To stop sending**, use the switch on `/admin`. What comes while it is off isn't sent later.
- **If something fails**, the box on `/admin` shows the last problem in plain words, and the Render log has lines that start with `Push:`. Neither shows an address or a key.
- **Which addresses the server may call:** the list `SERVICES` in `backend/app/services/web_push.py`. A new push service has to be added there.
- **Speed:** up to 8 requests at a time to each push service. On this project's measurements with a tenth of a processor, as on Render's free plan, about 2,000 a minute.

### Weekly email

Run `backend/supabase_weekly_email.sql` after `backend/supabase_push.sql`, **before** deploying a backend that uses it. The backend from before works with it too, and the new one also starts without it, only without this email. It is safe to re-run, and so are the older files after it. It ends with its own check: every row should say `OK`. It also makes the public Storage bucket `email-art` for the pictures; only the backend can write to it.

Then, on Render, set `BREVO_API_KEY` 🔒: an **API key** from Brevo (SMTP & API → API Keys), not the SMTP key that Supabase uses. The sender `footballiq.neub@gmail.com` has to be a verified sender in Brevo; it is `SENDER` in `backend/app/services/brevo.py`.

**Before switching it on:**

1. `/admin`, "Weekly email", "See the email", then "Send me a test". The test goes only to your own address, also while the switch is off.
2. If it says that Brevo blocks this server's IP address: in Brevo under Security → Authorized IPs, allow the addresses that Render lists for the service (Connect → Outbound), or turn the check off for API keys.
3. In the email that arrives, tap both links at the bottom. In its raw source ("Show original" in Gmail) look for `List-Unsubscribe`: Brevo may add a header of its own beside ours.
4. Turn the switch on. From then on people are asked, and the next Monday is the first one.

- **Without the key** nobody sees anything of it, not even on `/admin`.
- **If Brevo refuses** (401, 402, 403 or 429) sending stops at once and `/admin` says why. It tries again 20 hours later, or as soon as a test arrives.
- **To stop sending**, use the switch. What wasn't sent by Friday isn't sent later.
- **Brevo's tracking:** Brevo can note who opens an email and which links are tapped, and rewrites the links for that. How far it can be turned off depends on the plan; look under Transactional → Settings → Tracking. The privacy page says that it can happen.
- **The log** has lines that start with `Weekly email:`. They never show an address or a link's token.

### Profile photos

Nothing to run. A photo is uploaded to `avatars/<user id>/`; the backend copies it to `avatars/shown/<a name nobody can guess>` and shows that copy, so its link doesn't say whose it is. The storage policies already keep browsers out of `shown/`.

Photos from before this get their copy from a job that starts two minutes after a deploy and then runs every hour, 10 photos at a time with a 30-second break. For each photo it copies the file, checks that the new link opens, saves it in the account, and then updates the person's comments. The upload is deleted a week later, after checking again. If a step fails, the old photo stays and the next run tries again.

- **Progress:** `/admin`, "Background jobs", "Photo links": how many photos have the new link, how many failed, and how many can't because their file is gone. The Render log has the same, in lines that start with `Photo links:`, and the reason for each failure.
- **Pause:** set `PHOTO_LINKS=0` on Render. Nothing more is copied or deleted by the job, and it carries on from the same place when you remove the setting. Photos that people save meanwhile still get the new kind of link at once.
- **Undo:** put the previous version back, within a week of the first run; it uses the uploads, which are still there. If you need longer, pause first: then no upload is deleted. Later than that, people whose upload is gone show their Google photo or initials until this version is back.
- **Deleting an account by hand in Supabase:** delete the person's folder in Storage and the file named in `raw_app_meta_data -> 'photo' ->> 'file'` too. "Delete account" in the app does both.

### An old `feedback` table

The live database has a `feedback` table from early in the project. No SQL file creates it and the app doesn't use it, so a new database doesn't have it and doesn't need it. `backend/supabase_browser_access.sql` closes it to browsers where it exists and keeps its rows. When someone deletes their account, their rows in it are deleted too.

### Admins and moderators

Roles need no table and no setting: they are in Supabase Auth's `app_metadata`. To make the first admin, sign up in the app, then run this in the Supabase SQL editor with that email in the third line:

```sql
update auth.users
set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"role": "admin"}'::jsonb
where email = lower('you@example.com')
returning email, raw_app_meta_data ->> 'role' as role;
```

It should answer with one row: the email and `admin`. Sign out and back in to see `/admin`. Moderators are made there, in the "Users" table, without SQL. What each role may do, and the SQL to list or remove admins: [README](README.md#admins-and-moderators).

## 4. Order

1. Deploy the backend and check `/health`.
2. Deploy the frontend with `VITE_API_BASE_URL` pointing at it.
3. Put the Vercel URL into the backend's `ALLOWED_ORIGINS` (Render redeploys) and into the Supabase URL configuration.
4. Set up custom SMTP and test it, then turn on "Confirm email".
5. Sign up and make yourself an admin (section 3, "Admins and moderators").

## 5. Render free: keep the server awake

**An uptime monitor calls `/health` every 5 minutes**, so the server doesn't sleep. Goals, countdowns and all other notifications depend on it. Set one up on a new installation (e.g. UptimeRobot: type HTTP(s), the backend's address with `/health`, every 5 minutes). `/health` answers at once and asks neither the database nor the football API. Running all month uses about 744 of Render's 750 free instance hours, so that only works for one free service. The monitor also shows when the server was down.

Without the monitor, a free service stops after **15 minutes without incoming requests**. The next request wakes it, which takes about a minute. Visitors then see a slow first load; the app's own requests wait for it. While it sleeps, nothing runs:

| What | While asleep | After waking |
|---|---|---|
| Cache warm-up | Stops | Starts 5 s after wake. Data cached in Supabase (`api_cache`) survives, so pages still load. Lists that change often are saved there every 10 minutes at most, so after a restart they are fetched again; the first requests after a long sleep may wait on the 10-a-minute football API limit. |
| Notifications (reminders, kick-off, results, postponements, table changes, scorers) | None sent | Starts 60 s after wake, then every 5 min. It only looks at yesterday to tomorrow, so events older than yesterday are never sent. Already-sent ones aren't repeated (dedupe key in the database). |
| Goals and countdowns (live watcher) | None sent | Starts 20 s after wake. A goal missed in up to 15 minutes is still sent, with the newest score; after a longer sleep it only takes over the scores. A countdown more than 5 minutes late is skipped. |
| Notifications on phones and computers | None sent | Starts 10 s after wake. Goals, kick-offs and countdowns of the last 10 minutes and everything else of the last 2 hours are sent; what is older isn't. |
| Weekly email | None sent | Goes on after wake: if the server was asleep on Monday at 08:00, it is sent later that day. Nobody gets it twice. |
| Grading of saved predictions | n/a | Done when someone opens their predictions, so nothing is lost. The "your prediction was graded" notification is missed for matches older than yesterday. |
| Prediction league grading | n/a | The notifier grades on wake; opening the league also grades late matches. Scores stay correct. |
| League: the model's own picks | Not recorded | Recorded when the notifier runs or someone opens the league. A match that kicks off while the server sleeps gets no model pick (the kick-off lock refuses it). |
| Club Elo (league model) | Kept in memory, lost on sleep | Rebuilt by the notifier about a minute after wake (from cached seasons). |
| Daily download of international results, goalscorers and shootouts (model data + national-team results) | Doesn't run | Its "last run" time is stored in Supabase, but the downloaded files are saved on Render's disk, which is reset on every restart and redeploy. After a wake the model serves the committed dataset until the next daily download, up to 24 h later. |
| Rate limits (football API, Wikipedia, 20 AI answers per user per hour) | n/a | In memory: they restart from zero on every wake. |
| Community invitations, if they aren't all sent yet | Stops | Goes on 60 s after wake. Nobody gets two. |
| Match rooms in Community | Don't end, and take over no new kick-off time | Checked 15 s after wake, then every minute. A room whose match ended meanwhile becomes read-only, and its 24 hours count from 3 and a half hours after the kick-off at the latest, not from the wake-up. Invitations that are over aren't shown. Nothing is done twice. |
| Photo links | Stops | Starts 2 min after wake, then every hour, from where it was. |
| Admin dashboard job status | Shows the last run before the sleep | Updated by the next run |

## 6. Known limits

- **Render's free tier sleeps** after 15 minutes without requests, if the uptime monitor stops: the next visit is slow, and no notifications are created meanwhile (section 5).
- **Scores are delayed** on football-data.org's free plan, so live scores and full-time alerts are late too, and so are goals that API-Football doesn't have first. The free data also has no scorers.
- **Notifications on an iPhone or iPad** need FIFA-IQ on the home screen, and iOS or iPadOS 16.4 or later. In Brave, "Use Google services for push messaging" has to be on.
- **Turning notifications on can take up to half a minute** the first time: the browser signs up with its push service first.
- **An iPhone in silent mode mutes the notification sound.** The toast still shows.
- **Emails may land in Spam** unless you send from your own domain, authenticated with your email provider (SPF, DKIM and DMARC).
