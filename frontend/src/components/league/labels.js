import { toIsoDate } from '../../utils/football'

export const teamName = (team) => team?.short_name || team?.name

/** Result label for a pick ("Barça win", "Draw"). */
export const pickLabel = (pick, match) =>
    pick === 'draw' ? 'Draw' : `${teamName(pick === 'home' ? match.home_team : match.away_team)} win`

export const scoreText = ({ home, away }) => `${home}–${away}`

/** Whole local days from today to a match: 0 today, 1 tomorrow. */
export const daysUntil = (utc, today = new Date()) => {
    const day = (date) => Date.parse(toIsoDate(date))
    return Math.round((day(new Date(utc)) - day(today)) / 86_400_000)
}

/** A round's dates: "21 to 27 December", "28 December to 3 January". */
export const roundDates = (start, end) => {
    const [from, to] = [start, end].map((iso) => new Date(`${iso}T12:00:00Z`))
    const text = (date, options) => date.toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })
    const full = { day: 'numeric', month: 'long' }
    return `${text(from, from.getUTCMonth() === to.getUTCMonth() ? { day: 'numeric' } : full)} to ${text(to, full)}`
}

// From ml/reports/club_elo.md (held-back season).
export const CLUB_MODEL_TESTED =
    'For club matches the model uses club Elo. On the 2025/26 season it was right in 51.4% of 1,940 matches; always picking the home team gives 44.6%.'
