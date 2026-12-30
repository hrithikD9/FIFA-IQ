#!/usr/bin/env bash
# Run every migration in README order on a plain Postgres, run each one again, then the SQL tests.
#   DATABASE_URL=postgres://user:pass@host:5432/db backend/tests/sql/run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
backend="$(cd "$here/../.." && pwd)"
PSQL="${PSQL:-psql}"
export PGOPTIONS="-c client_min_messages=warning"
run() { echo "== $1"; "$PSQL" "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$1"; }

run "$here/supabase_stub.sql"
migrations=(
    supabase_schema supabase_football_api supabase_predictions_grading supabase_follows
    supabase_notifications supabase_predictions_fix supabase_security_policies
    supabase_admin_stats supabase_league supabase_league_fairness
    supabase_avatars supabase_profiles supabase_ai_answers supabase_club_ai supabase_legends
    supabase_match_comments supabase_comment_moderation supabase_comment_replies
    supabase_moderation_log supabase_browser_access supabase_comment_privacy
    supabase_notifications_dismissed supabase_comment_club supabase_fan_card supabase_community
    supabase_community_one_reaction supabase_community_emoji_unread
    supabase_community_talking_mentions supabase_community_match_rooms supabase_live_alerts supabase_push
    supabase_weekly_email
)
for f in "${migrations[@]}"; do
    run "$backend/$f.sql"
done
# Every file is safe to re-run: none may bring back access that a later one removed.
access() { "$PSQL" "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -At -f "$here/access_snapshot.sql"; }
before="$(access)"
[ -n "$before" ] || { echo "TEST FAILED: the access snapshot is empty"; exit 1; }
for f in "${migrations[@]}"; do
    run "$backend/$f.sql"
    after="$(access)"
    if [ "$after" != "$before" ]; then
        echo "TEST FAILED: running $f.sql again changed who can do what (< before, > after):"
        diff <(echo "$before") <(echo "$after") || true
        exit 1
    fi
done
# Demo-only seed functions: applied here only so test_demo_seed.sql can test them.
run "$backend/demo/supabase_demo_seed.sql"
for t in "$here"/test_*.sql; do
    run "$t"
done
# Every committed legend file (what scripts.legends_seed sends) passes the legends tables' checks.
n=0
for f in "$backend"/data/legends/Q*.json; do
    "$PSQL" "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -v rec="$(cat "$f")" -o /dev/null \
        <<< "select public.legends_upsert(:'rec'::jsonb, $n);"
    n=$((n + 1))
done
loaded="$("$PSQL" "$DATABASE_URL" -At -c "select count(*) from public.legends")"
[ "$loaded" -eq "$n" ] || { echo "TEST FAILED: $n legend files, $loaded loaded"; exit 1; }
echo "== $n legend files loaded"
echo "All migrations and SQL tests passed."
