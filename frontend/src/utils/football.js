// Formatting helpers for normalized /football API data.

export const userTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

export const utcOffsetLabel = (date = new Date()) => {
    const minutes = -date.getTimezoneOffset()
    const sign = minutes >= 0 ? '+' : '-'
    const abs = Math.abs(minutes)
    const hours = Math.floor(abs / 60)
    const rest = abs % 60
    return `UTC${sign}${hours}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`
}

/** Local calendar date as YYYY-MM-DD (not UTC). */
export const toIsoDate = (date) => {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export const fromIsoDate = (iso) => {
    const [y, m, d] = iso.split('-').map(Number)
    return new Date(y, m - 1, d)
}

export const addDays = (date, days) => {
    const next = new Date(date)
    next.setDate(next.getDate() + days)
    return next
}

export const formatDayShort = (date) =>
    date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

export const formatKickoff = (utc) =>
    new Date(utc).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })

export const formatMatchDate = (utc) => {
    const date = new Date(utc)
    const sameYear = date.getFullYear() === new Date().getFullYear()
    return date.toLocaleDateString(undefined, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        ...(sameYear ? {} : { year: 'numeric' }),
    })
}

export const formatLongDate = (utc) =>
    new Date(utc).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

export const relativeDayLabel = (date, today = new Date()) => {
    const diff = Math.round((fromIsoDate(toIsoDate(date)) - fromIsoDate(toIsoDate(today))) / 86_400_000)
    if (diff === 0) return 'Today'
    if (diff === -1) return 'Yesterday'
    if (diff === 1) return 'Tomorrow'
    return date.toLocaleDateString(undefined, { weekday: 'long' })
}

export const teamCode = (team) => {
    if (!team) return '—'
    if (team.tla) return team.tla
    const words = (team.short_name || team.name || '').split(/\s+/).filter(Boolean)
    if (words.length > 1) return words.slice(0, 3).map((w) => w[0]).join('').toUpperCase()
    return (words[0] || '—').slice(0, 3).toUpperCase()
}

export const initials = (name) =>
    (name || '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || '?'

export const STATUS_LABELS = {
    scheduled: 'Scheduled',
    live: 'Live',
    halftime: 'Half-time',
    finished: 'Full time',
    postponed: 'Postponed',
    suspended: 'Suspended',
    cancelled: 'Cancelled',
}

export const STATUS_TONES = {
    scheduled: 'neutral',
    live: 'live',
    halftime: 'accent',
    finished: 'win',
    postponed: 'momentum',
    suspended: 'momentum',
    cancelled: 'loss',
}

export const isPostponedLike = (status) => ['postponed', 'suspended', 'cancelled'].includes(status)

export const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd']
    const v = n % 100
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`
}

export const prettyStage = (stage) =>
    stage
        ? stage
              .toLowerCase()
              .split('_')
              .map((w) => w[0].toUpperCase() + w.slice(1))
              .join(' ')
        : null

/** 'W' | 'D' | 'L' for `teamId` in a finished normalized match, else null. */
export const resultFor = (match, teamId) => {
    const winner = match?.status === 'finished' ? match.score.winner : null
    if (!winner) return null
    if (winner === 'draw') return 'D'
    const isHome = match.home_team?.id === teamId
    return (winner === 'home') === isHome ? 'W' : 'L'
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", else a date. */
export const timeAgo = (iso, now = new Date()) => {
    if (!iso) return '—'
    const then = new Date(iso)
    const mins = Math.round((now - then) / 60_000)
    if (Number.isNaN(mins)) return '—'
    if (mins < 1) return 'just now'
    if (mins < 60) return `${mins} min ago`
    const hours = Math.round(mins / 60)
    if (hours < 24) return `${hours} h ago`
    const days = Math.round(hours / 24)
    if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`
    return then.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** 0.4234 -> "42%" */
export const pct0 = (p) => `${Math.round((Number(p) || 0) * 100)}%`

/**
 * Whole percentages of a home / draw / away split that add up to exactly 100
 * (largest remainder: floor each, then give the missing points to the largest
 * remainders). 0.8155 / 0.1365 / 0.048 -> [81, 14, 5], not 82 / 14 / 5.
 */
export const splitPercents = (...probs) => {
    const values = probs.map((p) => Number(p) || 0)
    const total = values.reduce((a, b) => a + b, 0)
    if (total <= 0) return values.map(() => 0)
    const exact = values.map((v) => (v / total) * 100)
    const shown = exact.map(Math.floor)
    const order = exact.map((v, i) => i).sort((a, b) => exact[b] - shown[b] - (exact[a] - shown[a]))
    const missing = 100 - shown.reduce((a, b) => a + b, 0)
    order.slice(0, missing).forEach((i) => {
        shown[i] += 1
    })
    return shown
}

// Competition code -> prediction match type (see backend MatchType).
export const COMPETITION_MATCH_TYPES = { WC: 'world_cup', EC: 'tournament' }

/** Match types the prediction model knows. */
export const MATCH_TYPES = [
    { value: 'friendly', label: 'Friendly' },
    { value: 'qualifier', label: 'Qualifier' },
    { value: 'tournament', label: 'Tournament' },
    { value: 'world_cup', label: 'World Cup' },
]

// Host nations by competition code and tournament year (names as the data provider spells them).
const TOURNAMENT_HOSTS = {
    WC: { 2026: ['united states', 'usa', 'mexico', 'canada'] },
}

const isHost = (team, match) => {
    const hosts = TOURNAMENT_HOSTS[match.competition?.code]?.[new Date(match.utc_date).getUTCFullYear()] ?? []
    return [team?.name, team?.short_name].some((n) => n && hosts.includes(n.toLowerCase()))
}

/**
 * Whether a fixture link starts as a neutral venue. Internationals are neutral
 * unless the listed home side hosts the tournament and the away side doesn't.
 * If only the away side hosts, it stays neutral: the model can only give the
 * listed home side the advantage. The user can always change the venue.
 */
const neutralVenue = (match) =>
    Boolean(match.is_international) && !(isHost(match.home_team, match) && !isHost(match.away_team, match))

/** Router state for "Predict with AI" links. */
export const predictionState = (match) => ({
    home: match.home_team?.name,
    away: match.away_team?.name,
    externalMatchId: match.id,
    neutral: neutralVenue(match),
    competition: match.competition?.name,
    utcDate: match.utc_date,
    homeCrest: match.home_team?.crest ?? null,
    awayCrest: match.away_team?.crest ?? null,
    matchType: COMPETITION_MATCH_TYPES[match.competition?.code] ?? 'friendly',
})

/**
 * Link to a player's page. The club id helps when the data provider lists only
 * the player's national team (their club stats are then found from it).
 */
export const playerPath = (playerId, teamId) => `/players/${playerId}${teamId ? `?team=${teamId}` : ''}`
