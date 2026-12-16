import { flagUrl } from './flags'

// Helpers for the Legends pages. Nothing here fills a gap with a guess: missing data
// stays null, and the page shows NOT_AVAILABLE.

export const NOT_AVAILABLE = 'Not available'
export const GOAT_ID = 'Q615'

/** "1972–1987", "2004–present", "1950" (one season), or null with no senior career on record. */
export function careerSpan(career) {
    if (!career?.first) return null
    if (career.present) return `${career.first}–present`
    if (!career.last || career.last === career.first) return `${career.first}`
    return `${career.first}–${career.last}`
}

/** "2026–" for a spell still going, "2018" for one season. */
export function yearsLabel(start, end, ongoing = false) {
    if (!start && !end) return null
    if (ongoing || (start && !end)) return `${start}–`
    if (!start || start === end) return `${end}`
    return `${start}–${end}`
}

/** A nation's flag: our usual flags by name (historic teams included), else flagcdn by code. */
export function legendFlagUrl(nation, code) {
    return flagUrl(nation) ?? (code ? `https://flagcdn.com/${code}.svg` : null)
}

/** Which of our own icons an achievement gets: a cup for team honours (a medal for Olympic
 * ones); for individual awards a ball, a boot for goalscoring, else a medal. */
export function achievementIcon(name, { honour = false } = {}) {
    const n = (name || '').toLowerCase()
    if (honour) return /olympic/.test(n) ? 'medal' : 'cup'
    if (/ballon|golden ball|\bball\b/.test(n)) return 'ball'
    if (/shoe|boot|goal ?scorer|pichichi|capocannoniere|torjäger|golden foot/.test(n)) return 'boot'
    return 'medal'
}

const firstSeasonYear = (s) => parseInt(String(s), 10) || 0

/**
 * Team honours grouped by competition: [{ competition, team, seasons, count }], the national
 * team's first, then the most won. Every season keeps its own source for the detail page.
 */
export function groupHonours(honours, nation) {
    const groups = new Map()
    for (const h of honours ?? []) {
        const key = `${h.team}|${h.competition}`
        if (!groups.has(key)) groups.set(key, { competition: h.competition, team: h.team, items: [] })
        groups.get(key).items.push(h)
    }
    return [...groups.values()]
        .map((g) => ({ ...g, seasons: g.items.map((h) => h.season), count: g.items.length }))
        .sort(
            (a, b) =>
                Number(b.team === nation) - Number(a.team === nation) ||
                b.count - a.count ||
                firstSeasonYear(a.seasons[0]) - firstSeasonYear(b.seasons[0]),
        )
}

/** Individual awards grouped by name: [{ name, years, count, source }], the most won first. */
export function groupAwards(awards) {
    const groups = new Map()
    for (const a of awards ?? []) {
        if (!groups.has(a.name)) groups.set(a.name, { name: a.name, years: [], count: 0, source: a.source })
        const g = groups.get(a.name)
        g.count += 1
        if (a.year) g.years.push(a.year)
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || (a.years[0] ?? 9999) - (b.years[0] ?? 9999))
}

/** "2009, 2010, 2011 …" with at most `max` shown. */
export function listYears(years, max = 6) {
    if (!years?.length) return null
    const shown = years.slice(0, max).join(', ')
    return years.length > max ? `${shown} and ${years.length - max} more` : shown
}

/** First-team clubs, each once, in career order. */
export function careerClubs(clubs) {
    const seen = new Set()
    return (clubs ?? []).filter((c) => c.first_team && !seen.has(c.name) && seen.add(c.name))
}

/** "10 Mar 1987" from "1987-03-10"; the year alone when that is all we have. */
export function formatDate(date, year) {
    if (date) {
        const d = new Date(`${date}T00:00:00Z`)
        if (!Number.isNaN(d.getTime())) return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    }
    return year ? String(year) : null
}
