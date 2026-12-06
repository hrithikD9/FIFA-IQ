# FIFA-IQ

FIFA-IQ is a football intelligence web app: live and recent football data (fixtures, results, live scores, teams, players) plus match outcome prediction for international matches, with user and admin dashboards.

## Features

- **Fixtures, Results & Scorecards, Live Scores**: real data from football-data.org, with head-to-head records.
- **Teams and Players**: club profiles, squads, league tables, top scorers and player profiles (photos and bios from TheSportsDB; missing photos are filled from Wikipedia / Wikimedia Commons). FC Barcelona is the featured club.
- **Match Prediction** (international matches only): home / draw / away probabilities from a deep-learning model, with the reasons behind each forecast. Predictions can be saved and are **graded automatically** against real results. A built-in **model check** grades the model on the 2026 World Cup.
- **Fan vs AI League**: pick upcoming results before kick-off (3 points for the exact score, 1 for the result) and compete with the FIFA-IQ model, which picks every match: club Elo for club games (`ml/reports/club_elo.md`), the deep-learning model for internationals.
- **Football history**: every men's World Cup since 1930 (hosts, champions, finals, goals per match), computed from the results dataset.
- **User dashboard**: your prediction history and grades, the featured club, upcoming fixtures and recent results.
- **Admin dashboard**: users, prediction activity, model accuracy and external API health.

> **Prediction model (`dl-1.0`):** a multi-layer neural network (PyTorch, 20 → 64 → 32 → 3) trained on international results up to 11 June 2026, using Elo ratings, recent form, head-to-head, venue and match type. On the **2026 World Cup, which it never saw in training**, it matches a strong Elo baseline (66.3% vs 64.4% accuracy over 104 matches, a difference of about two matches), with better Brier score (0.488 vs 0.501) and good calibration; uniform guessing scores Brier 0.667. With 104 matches the 95% intervals are wide (accuracy 56.7% to 75.0% for the model, 54.8% to 73.1% for Elo). Full report: `ml/reports/evaluation.md`.

## Project structure

| Path | What it is |
|---|---|
| `frontend/` | React 19 + Vite + Tailwind CSS single-page app |
| `backend/` | FastAPI API (Python), Supabase for auth and data |
| `backend/supabase_*.sql` | Database schema and migrations (run in the Supabase SQL editor) |
| `backend/app/ml/` | Feature engine, served model (NumPy) and the results dataset |
| `ml/` | Model training (PyTorch) and evaluation reports |
| `backend/tests/` | Backend tests (pytest) |

## Setup

### 1. Accounts and keys

- A **Supabase** project (database and authentication).
- A free **football-data.org** API key: <https://www.football-data.org/client/register>.
- TheSportsDB needs no key (its public free key is used).

### 2. Database

In the Supabase SQL editor, run these files **in order** (each is safe to re-run):

1. `backend/supabase_schema.sql`: teams, matches, predictions and access policies
2. `backend/supabase_football_api.sql`: football API cache and request log
3. `backend/supabase_predictions_grading.sql`: prediction grading and model versions
4. `backend/supabase_follows.sql`: followed clubs, national teams and players
5. `backend/supabase_notifications.sql`: notifications, notification settings and notifier state
6. `backend/supabase_predictions_fix.sql`: one match row per real fixture, so saved predictions never overwrite each other
7. `backend/supabase_security_policies.sql`: removes browser write access the app doesn't use (predictions, follows) and limits notification updates to `read_at`
8. `backend/supabase_admin_stats.sql`: admin dashboard counts computed in the database (not capped at 1,000 rows)
9. `backend/supabase_league.sql`: Fan vs AI prediction league (picks locked at kick-off, leaderboard)

### 3. Backend

Create `backend/.env`:

```env
SUPABASE_URL=https://<project>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<service role key>    # server only, never in the frontend
FOOTBALL_DATA_API_KEY=<football-data.org key>
# Optional
HIGHLIGHTLY_API_KEY=<highlightly.net key>       # goal scorers, cards, substitutions and lineups on scorecards
HIGHLIGHTLY_DAILY_RESERVE=5                     # stop calling Highlightly when this many daily requests are left
CORS_ORIGINS=http://localhost:5173              # comma-separated allowed origins
FOOTBALL_WARMUP=1                               # background cache warm-up (0 to disable)
NOTIFIER=1                                      # background notifications for followers (0 to disable)
NOTIFIER_INTERVAL_SECONDS=300                   # how often the notifier runs
```

```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

The API runs at <http://localhost:8000>; interactive docs are at <http://localhost:8000/docs>.

### 4. Frontend

Create `frontend/.env`:

```env
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon / publishable key>
VITE_API_BASE_URL=http://localhost:8000/api/v1   # optional, this is the default
VITE_HOME_CAROUSEL_STYLE=deck                    # optional: homepage highlights transition, "deck" (default) or "slide"
```

```bash
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>.

### 5. Make an admin

Admin access comes from server-controlled metadata. In the Supabase SQL editor:

```sql
update auth.users
set raw_app_meta_data = raw_app_meta_data || '{"role": "admin"}'::jsonb
where email = '<your email>';
```

Sign out and back in for it to take effect. Admins see `/admin`; regular users see `/dashboard`.

## Prediction model

The backend serves the trained model with NumPy only; PyTorch is needed just to train it.

```bash
cd ml
python -m venv venv
venv/bin/pip install numpy==2.5.5
venv/bin/pip install torch==2.15.0 --index-url https://download.pytorch.org/whl/cpu
venv/bin/python update_data.py   # optional: download the latest international results
venv/bin/python train.py         # ~15 s on a laptop CPU
venv/bin/python train.py --report-only   # rewrite ml/reports from the saved model (no retraining)
```

Club Elo, used by the prediction league, is checked on a held-back season with `ml/club_elo_report.py` (needs `FOOTBALL_DATA_API_KEY`; about 18 requests, paced for the free tier): 51.4% of 2025/26 results against 44.6% for always picking the home side, Brier 0.596 against 0.646.

Training writes `backend/app/ml/artifacts/` (weights and metadata) and `ml/reports/evaluation.{md,json}`. Restart the backend afterwards. `PREDICTION_MODEL=baseline` in `backend/.env` switches back to the old formula for comparison.

With the notifier on (`NOTIFIER=1`), the backend also downloads the latest international results once a day and, if the file passes the same checks as `update_data.py`, serves the model with it (same weights, no retraining). The prediction page shows "Model data up to <date>".

How leakage is avoided: features for a match use only matches **before** its date; the World Cup test set is excluded from training; and when predicting a match that has already been played (from a fixture link or the model check), the backend uses the local match date and real venue, so the result never feeds into the forecast.

## Tests and checks

From the repository root:

```bash
npm run lint            # frontend ESLint
npm run build           # frontend production build
npm run test:frontend   # frontend unit and component tests (Vitest + Testing Library)
npm run test:backend    # backend tests (pytest; activate backend/venv first)
```

## Free data tier limits

football-data.org's free plan allows **10 requests per minute**, has **delayed** (not real-time) scores, and no lineups, goal scorers, match statistics or national-team profiles. Scorecards get goal scorers (with minutes and assists), cards, substitutions and lineups from **Highlightly** (free plan: 100 requests a day) for La Liga, the Premier League, Bundesliga, Serie A, Ligue 1, the Champions League and the World Cup. Details are fetched only when a scorecard is opened, and finished matches are cached for 30 days, so each match costs about 3 requests once. The backend caches every response (memory + Supabase), rate-limits itself, serves the last saved copy if the provider fails, and refreshes common data in the background. The app labels data the free tier cannot provide instead of showing invented numbers.

## Security notes

- Keep `.env` files out of version control (they are git-ignored).
- The service role key bypasses database row-level security, so it must only ever be used by the backend.
- All football endpoints require a signed-in user, so anonymous traffic cannot use up the API quota.
