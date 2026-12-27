// Match rooms in Community: what is said about their match. The server ends them (backend/app/services/community_matches.py).

const day = (ms) => new Date(ms).toDateString()

/** The kick-off in the user's time zone: "Today, 21:00", "Tomorrow, 21:00" or "Sat, Jan 2, 21:00". */
export const kickoffText = (kickoff, now) => {
    const at = new Date(kickoff)
    const time = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    if (day(at) === day(now)) return `Today, ${time}`
    if (day(at) === day(now + 24 * 3600_000)) return `Tomorrow, ${time}`
    return `${at.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`
}

const ENDED = { postponed: 'Postponed', cancelled: 'Cancelled' }

export const isOn = (room, now) => !room.ended_at && Date.parse(room.kickoff) <= now

/** The kick-off, "Live", or how it ended. */
export const matchStatus = (room, now) => (room.ended_at ? (ENDED[room.end_reason] ?? 'Full time') : isOn(room, now) ? 'Live' : kickoffText(room.kickoff, now))

const WHY = {
    finished: 'The match is over, so this room is read-only.',
    postponed: 'The match was postponed, so this room is read-only. If a new date is set before it is deleted, it opens again.',
    cancelled: 'The match was cancelled, so this room is read-only.',
}

/** Why nobody can write in a room that has ended, and when it goes. */
export const endText = (room, now) => `${WHY[room.end_reason] ?? WHY.finished} It will be deleted ${kickoffText(room.deleted_at, now).replace(/^To/, 'to')}.`

/** Those that haven't ended first, then by their kick-off. */
export const byKickoff = (a, b) => Boolean(a.ended_at) - Boolean(b.ended_at) || Date.parse(a.kickoff) - Date.parse(b.kickoff)
