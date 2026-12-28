/*
 * Live-score toasts: compare one poll of /matches/live with the previous one and say what
 * changed in matches of the teams a user follows (kick-off, a match that left the feed).
 * Goals and countdowns come from the server only, as notifications (services/live_watcher.py). Pure functions; components/notifications/LiveToasts.jsx does the polling.
 *
 * Honest wording: the free data plan has delayed scores, and a followed player shows up as
 * their club's match.
 *
 * Toast keys match the notifier's dedupe keys where it sends the same event
 * (live:<id> kick-off, result:<id> full time), so a toast and a notification row for
 * one event are shown once.
 */

const DELAY_NOTE = 'scores are delayed on the free data tier'

const teamName = (team) => team?.short_name || team?.name || 'TBD'
const competition = (m) => m.competition?.name || 'Match'
const matchLink = (m) => `/results/${m.id}`

/** Team ids to watch: followed clubs and national teams, and the clubs of followed players. */
export const followedTeams = (follows = []) => {
    const clubs = new Set()
    const nations = new Set()
    follows.forEach((f) => {
        if (f.entity_type === 'club') clubs.add(Number(f.entity_id))
        else if (f.entity_type === 'national_team') nations.add(Number(f.entity_id))
        else if (f.entity_type === 'player' && f.meta?.team_id != null) clubs.add(Number(f.meta.team_id))
    })
    return { clubs, nations }
}

/** `teams.matchIds` (optional): matches watched with "Notify me", whoever plays. */
export const isFollowedMatch = (m, teams) => {
    if (teams.matchIds?.has(m.id)) return true
    const ids = m.is_international ? teams.nations : teams.clubs
    return ids.has(m.home_team?.id) || ids.has(m.away_team?.id)
}

// `kind`: the notification type whose setting turns this toast off.
export const kickOffToast = (m) => ({
    key: `live:${m.id}`,
    matchId: m.id,
    kind: 'match_reminder',
    title: `Kick-off: ${teamName(m.home_team)} vs ${teamName(m.away_team)}`,
    message: `${competition(m)} · live now (${DELAY_NOTE})`,
    link: matchLink(m),
})

/** The same title and outcome as the notifier's full-time notification. */
export const fullTimeToast = (m) => {
    const home = teamName(m.home_team)
    const away = teamName(m.away_team)
    const s = m.score ?? {}
    let title = `FT: ${home} ${s.home}–${s.away} ${away}`
    let outcome
    if (s.penalties?.home != null) {
        title += ` (${s.penalties.home}–${s.penalties.away} pens)`
        outcome = `${s.advanced === 'home' ? home : away} win on penalties`
    } else if (s.winner === 'draw') {
        outcome = 'Draw'
    } else {
        outcome = `${s.winner === 'home' ? home : away} win`
    }
    return { key: `result:${m.id}`, matchId: m.id, kind: 'result', title, message: `${competition(m)} · ${outcome}`, link: matchLink(m) }
}

/**
 * One successful poll against the baseline (a Map of match id -> match, or null before
 * the first poll). Returns the new baseline, the toasts, and `gone`: followed matches
 * that left the feed. A match leaving the feed is NOT a result: the caller checks each
 * one and puts it back in the baseline unless it really finished.
 *
 * - First poll: baseline only, no toasts.
 * - A followed match appears at 0-0 (or no score yet): kick-off. One that appears with
 *   goals already (missed while a poll failed) is added silently.
 */
export const diffLive = (baseline, matches, teams) => {
    const next = new Map(matches.map((m) => [m.id, m]))
    if (!baseline) return { baseline: next, toasts: [], gone: [] }

    const toasts = []
    matches.forEach((m) => {
        if (!isFollowedMatch(m, teams)) return
        if (!baseline.has(m.id) && !m.score?.home && !m.score?.away) toasts.push(kickOffToast(m))
    })
    const gone = [...baseline.values()].filter((m) => !next.has(m.id) && isFollowedMatch(m, teams))
    return { baseline: next, toasts, gone }
}
