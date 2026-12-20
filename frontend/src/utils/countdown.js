/*
 * Time to kick-off for an upcoming match, shown on match cards and the scorecard.
 *   24 h or more: "3d 4h"   under 24 h: "5h 12m"   under 1 h: "mm:ss" (ticks every second)
 * Kick-off times are UTC (`utc_date`); the remaining time doesn't depend on the time zone,
 * and the kick-off itself is always shown in the user's local time.
 */

export const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const OFF_STATUSES = new Set(['postponed', 'suspended', 'cancelled'])
const LIVE_STATUSES = new Set(['live', 'halftime'])

const pad = (n) => String(n).padStart(2, '0')

/** "3d 4h", "5h 12m", "mm:ss"; null once kick-off time is reached. Always rounded down. */
export const formatCountdown = (ms) => {
    if (!(ms > 0)) return null
    if (ms >= DAY_MS) return `${Math.floor(ms / DAY_MS)}d ${Math.floor((ms % DAY_MS) / HOUR_MS)}h`
    if (ms >= HOUR_MS) return `${Math.floor(ms / HOUR_MS)}h ${Math.floor((ms % HOUR_MS) / 60_000)}m`
    const seconds = Math.floor(ms / 1000)
    return `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`
}

/** The same, for screen readers: "3 days 4 hours". */
export const spokenCountdown = (ms) => {
    if (!(ms > 0)) return null
    const unit = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
    if (ms >= DAY_MS) return `${unit(Math.floor(ms / DAY_MS), 'day')} ${unit(Math.floor((ms % DAY_MS) / HOUR_MS), 'hour')}`
    if (ms >= HOUR_MS) return `${unit(Math.floor(ms / HOUR_MS), 'hour')} ${unit(Math.floor((ms % HOUR_MS) / 60_000), 'minute')}`
    return unit(Math.max(1, Math.ceil(ms / 60_000)), 'minute')
}

/**
 * What to show for a match now:
 *   { kind: 'countdown', text, ms, urgent }  before kick-off (urgent: under 1 h)
 *   { kind: 'soon' }      kick-off time has passed, the live feed hasn't confirmed it yet
 *   { kind: 'live' }      playing (its own status, or in the live feed)
 *   { kind: 'status', status }  postponed, suspended or cancelled: no timer
 *   { kind: 'none' }      finished, or no kick-off time
 */
export const countdownState = (match, now, inLiveFeed = false) => {
    const status = match?.status
    if (OFF_STATUSES.has(status)) return { kind: 'status', status }
    if (LIVE_STATUSES.has(status) || (status === 'scheduled' && inLiveFeed)) return { kind: 'live' }
    if (status !== 'scheduled') return { kind: 'none' }
    const kickoff = Date.parse(match.utc_date)
    if (Number.isNaN(kickoff)) return { kind: 'none' }
    const ms = kickoff - now
    if (ms <= 0) return { kind: 'soon' }
    return { kind: 'countdown', text: formatCountdown(ms), ms, urgent: ms < HOUR_MS }
}
