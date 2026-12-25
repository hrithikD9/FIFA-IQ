// Fake API responses for scripts/admin-screenshots.mjs. Every person here is made up.
// The model numbers match the real model's test on the 2026 World Cup
// (backend/app/ml/artifacts/meta.json), so slides built from these screenshots
// don't show invented accuracy.

export const NOW = new Date('2026-12-14T10:00:00Z')

const iso = (hoursAgo) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString()
const day = (daysAgo) => new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10)

export const ADMIN_USER = {
    id: '00000000-0000-4000-8000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'admin@fifa-iq.example',
    app_metadata: { provider: 'email', providers: ['email'], is_admin: true },
    user_metadata: { full_name: 'Demo Admin' },
    created_at: iso(24 * 90),
    last_sign_in_at: iso(1),
}

const FIRST = ['Amira', 'Ben', 'Chloe', 'Dev', 'Elena', 'Farid', 'Grace', 'Hugo', 'Ines', 'Jonah', 'Kemi', 'Luca', 'Maya', 'Nadia', 'Omar', 'Priya', 'Quinn', 'Rafael', 'Sara', 'Tariq']
const LAST = ['Rahman', 'Okafor', 'Silva', 'Novak', 'Haddad', 'Lindqvist', 'Moreau', 'Kowalski', 'Tanaka', 'Mensah']

const users = Array.from({ length: 58 }, (_, i) => {
    const first = FIRST[i % FIRST.length]
    const last = LAST[(i * 7) % LAST.length]
    return {
        id: `00000000-0000-4000-8000-${String(i + 2).padStart(12, '0')}`,
        email: `${first}.${last}${i}@example.com`.toLowerCase(),
        full_name: i % 9 === 4 ? null : `${first} ${last}`,
        avatar_url: null,
        role: i === 2 || i === 11 ? 'moderator' : 'user',
        provider: i % 3 === 0 ? 'email' : 'google',
        created_at: iso(24 * (2 + i * 1.6)),
        last_sign_in_at: i % 11 === 7 ? null : iso(3 + i * 5.5),
        prediction_count: (i * 37) % 53,
    }
})

export const USERS = {
    users: [
        {
            id: ADMIN_USER.id,
            email: ADMIN_USER.email,
            full_name: 'Demo Admin',
            avatar_url: null,
            role: 'admin',
            provider: 'email',
            created_at: ADMIN_USER.created_at,
            last_sign_in_at: ADMIN_USER.last_sign_in_at,
            prediction_count: 4,
        },
        ...users,
    ],
    total: users.length + 1,
}

const DAILY = [3, 5, 2, 8, 6, 11, 4, 0, 7, 9, 13, 6, 10, 12]

const PAIRS = [
    ['Argentina', 'France', 0.46, 0.27, 0.27],
    ['Spain', 'Brazil', 0.39, 0.29, 0.32],
    ['England', 'Germany', 0.41, 0.3, 0.29],
    ['Japan', 'Morocco', 0.35, 0.33, 0.32],
    ['Portugal', 'Netherlands', 0.4, 0.28, 0.32],
    ['Mexico', 'United States', 0.37, 0.31, 0.32],
]

export const OVERVIEW = {
    users: { total: USERS.total, new_7d: 4, active_7d: 23, admins: 1 },
    predictions: {
        total: 1386,
        last_7d: DAILY.slice(-7).reduce((a, b) => a + b, 0),
        predictors_7d: 17,
        daily: DAILY.map((count, i) => ({ date: day(DAILY.length - 1 - i), count })),
    },
    recent_predictions: PAIRS.map(([home, away, h, d, a], i) => ({
        id: 900 - i,
        user_id: users[i * 3].id,
        match_id: 500 + i,
        win_prob_home: h,
        draw_prob: d,
        win_prob_away: a,
        created_at: iso(0.4 + i * 2.7),
        home_team: home,
        away_team: away,
        user_email: users[i * 3].email,
        user_name: users[i * 3].full_name,
    })),
}

export const API_USAGE = {
    window_hours: 24,
    providers: [
        { provider: 'football-data.org', requests_24h: 1412, errors_24h: 23, rate_limited_24h: 19, avg_latency_ms: 312, last_request_at: iso(0.05), last_error: iso(2.2) },
        { provider: 'thesportsdb', requests_24h: 268, errors_24h: 2, rate_limited_24h: 0, avg_latency_ms: 486, last_request_at: iso(0.3), last_error: iso(9) },
    ],
    recent_errors: [
        { provider: 'football-data.org', endpoint: 'competitions/PL/standings', status_code: 429, ok: false, latency_ms: 120, error: 'rate limited', created_at: iso(2.2) },
        { provider: 'football-data.org', endpoint: 'competitions/SA/scorers', status_code: 429, ok: false, latency_ms: 98, error: 'rate limited', created_at: iso(2.3) },
        { provider: 'thesportsdb', endpoint: 'searchplayers.php', status_code: null, ok: false, latency_ms: 10000, error: 'timeout', created_at: iso(9) },
    ],
}

export const JOBS = {
    jobs: [
        { name: 'warmup', label: 'Cache warm-up', enabled: true, state: 'degraded', at: iso(0.2), detail: '3 of 12 steps skipped (rate limit)' },
        { name: 'notifier', label: 'Notifier', enabled: true, state: 'ok', at: iso(0.1), detail: '4 event(s), 9 notification(s) sent' },
        { name: 'league_refresh', label: 'League refresh', enabled: true, state: 'ok', at: iso(0.1), detail: 'Model picks and grading up to date' },
    ],
}

export const LEAGUE = {
    season_start: '2026-08-01',
    round_start: '2026-12-14',
    players: 27,
    picks_this_round: 64,
    fans: { points: 512, graded: 431, per_pick: 1.19 },
    model: { points: 389, graded: 286, per_pick: 1.36 },
}

export const MODEL_CHECK = {
    model: { name: 'Deep learning model (MLP)', version: 'dl-1.0', kind: 'deep-learning' },
    competition: { name: 'FIFA World Cup', code: 'WC' },
    coverage: { evaluated: 104, finished: 104 },
    summary: { accuracy: 0.6635, brier: 0.4884, uniform_brier: 0.6667 },
    matches: [],
}

export const MODEL_SUMMARY = {
    model: MODEL_CHECK.model,
    data_up_to: '2026-11-17',
    evaluation: { dataset_matches: 50093 },
}

const reported = (id, author, hoursAgo, fields) => ({
    id,
    external_match_id: 7,
    parent_id: null,
    reply_count: 0,
    match: { home: 'Barça', away: 'Real Sociedad' },
    author_name: users[author].full_name,
    is_mine: false,
    author_mute: null,
    first_reported_at: iso(hoursAgo + 2),
    last_reported_at: iso(hoursAgo),
    ...fields,
})

const MUTE = { id: 3, muted_until: iso(-20) }

export const REPORTED = {
    comments: [
        reported(31, 7, 1.5, { hidden: true, reports: 3, body: 'Sample comment with an insult, reported three times.' }),
        reported(28, 9, 6, { author_mute: MUTE, hidden: false, reports: 1, parent_id: 25, body: 'Sample reply that someone reported once.' }),
    ],
}

export const MUTES = {
    mutes: [{ ...MUTE, name: users[9].full_name, email: users[9].email, created_at: iso(4) }],
}

const person = (i) => ({ name: users[i].full_name, email: users[i].email })
const admin = { name: 'Demo Admin', email: ADMIN_USER.email }
const text = 'Sample comment with rude words.'

const announcement = 'Planned maintenance tonight\n\nFIFA-IQ will be down from 23:00 to 23:30. Your predictions and comments are safe.'

export const MODERATION_LOG = {
    entries: [
        { id: 5, created_at: iso(2), action: 'announce_everyone', external_match_id: null, comment_text: announcement, muted_until: null, actor: admin, target: null },
        { id: 4, created_at: iso(4), action: 'mute', external_match_id: 7, comment_text: text, muted_until: iso(-20), actor: person(2), target: person(9) },
        { id: 3, created_at: iso(4.1), action: 'remove_comment', external_match_id: 7, comment_text: text, muted_until: null, actor: person(2), target: person(9) },
        { id: 2, created_at: iso(50), action: 'make_moderator', external_match_id: null, comment_text: null, muted_until: null, actor: admin, target: person(2) },
    ],
}

/** Responses by API path (after /api/v1). Anything else gets a 404 and is reported. */
export const ROUTES = {
    'GET /admin/overview': OVERVIEW,
    'GET /admin/users': USERS,
    'GET /admin/api-usage': API_USAGE,
    'GET /admin/jobs': JOBS,
    'GET /admin/league': LEAGUE,
    'GET /admin/comments/reported': REPORTED,
    'GET /admin/mutes': MUTES,
    'GET /admin/moderation-log': MODERATION_LOG,
    'GET /notifications/preferences': { prefs: {} },
    'GET /profile/role': { role: 'admin', can_moderate: true },
    'GET /predictions/model-check': MODEL_CHECK,
    'GET /predictions/summary': MODEL_SUMMARY,
    'GET /status': { demo: false },
    'GET /football/matches/live': { matches: [], meta: {} },
    'GET /notifications/': { notifications: [], unread: 0 },
    'GET /notifications/unread-count': { unread: 0 },
    'GET /follows/': { follows: [] },
}
