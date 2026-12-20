/*
 * "Notify me" matches: kept in localStorage per user id, at most WATCH_LIMIT, each with its
 * kick-off time and team names so alerts can be sent without loading the match again.
 * A match is dropped after full time, or 7 days after kick-off (e.g. postponed for good).
 *
 * Alerts 1 hour and 15 minutes before kick-off are planned from the known kick-off time
 * (no polling). One whose moment has already passed is skipped, never sent late.
 * Kick-off and full time come from the live feed (components/notifications/LiveToasts).
 */

import { formatKickoff } from './football'

export const WATCH_LIMIT = 20
export const KEEP_AFTER_KICKOFF_MS = 7 * 24 * 3_600_000

export const ALERTS = [
    { id: 'soon60', before: 60 * 60_000, title: (e) => `1 hour to kick-off: ${e.home} vs ${e.away}` },
    { id: 'soon15', before: 15 * 60_000, title: (e) => `15 minutes to kick-off: ${e.home} vs ${e.away}` },
]

const storageKey = (userId) => `fi-watched:${userId}`
const teamName = (team) => team?.short_name || team?.name || 'TBD'

const valid = (e) => e && Number.isFinite(e.id) && !Number.isNaN(Date.parse(e.kickoff)) && typeof e.home === 'string' && typeof e.away === 'string'

export const readWatched = (userId) => {
    if (!userId) return []
    try {
        const list = JSON.parse(window.localStorage.getItem(storageKey(userId)) ?? '[]')
        return Array.isArray(list) ? list.filter(valid).slice(0, WATCH_LIMIT) : []
    } catch {
        return []
    }
}

export const saveWatched = (userId, list) => {
    if (!userId) return
    try {
        window.localStorage.setItem(storageKey(userId), JSON.stringify(list))
    } catch {
        // storage blocked: kept for this page only
    }
}

export const entryFor = (match) => ({
    id: match.id,
    kickoff: match.utc_date,
    home: teamName(match.home_team),
    away: teamName(match.away_team),
    competition: match.competition?.name ?? null,
})

/** Without matches whose kick-off was more than 7 days ago. */
export const pruneWatched = (list, now) => list.filter((e) => Date.parse(e.kickoff) + KEEP_AFTER_KICKOFF_MS > now)

/** { list, added, full }: `full` when the limit is reached (nothing is dropped to make room). */
export const addWatched = (list, match) => {
    if (list.some((e) => e.id === match.id)) return { list, added: false, full: false }
    if (list.length >= WATCH_LIMIT) return { list, added: false, full: true }
    return { list: [...list, entryFor(match)], added: true, full: false }
}

export const removeWatched = (list, id) => (list.some((e) => e.id === id) ? list.filter((e) => e.id !== id) : list)

/**
 * Bring a watched match up to date from fresh match data: removed after full time, and a
 * new kick-off time (rescheduled) or team names replace the stored ones. Returns the same
 * list when nothing changed.
 */
export const syncWatched = (list, match) => {
    const current = list.find((e) => e.id === match?.id)
    if (!current) return list
    if (match.status === 'finished') return removeWatched(list, match.id)
    const fresh = entryFor(match)
    if (fresh.kickoff === current.kickoff && fresh.home === current.home && fresh.away === current.away) return list
    return list.map((e) => (e.id === match.id ? { ...e, ...fresh } : e))
}

/**
 * The alerts still to come, from `now`: { key, at, kickoff, title, message, link }. An alert
 * whose time has passed (watched too late, or the page opened after it) is not included.
 */
export const plannedAlerts = (list, now) =>
    list.flatMap((e) => {
        const kickoff = Date.parse(e.kickoff)
        return ALERTS.map((a) => ({
            key: `${a.id}:${e.id}`,
            at: kickoff - a.before,
            kickoff,
            title: a.title(e),
            message: [e.competition, `kick-off ${formatKickoff(e.kickoff)}`].filter(Boolean).join(' · '),
            link: `/results/${e.id}`,
        })).filter((alert) => alert.at > now)
    })
