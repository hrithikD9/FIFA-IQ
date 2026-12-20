// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { WATCH_LIMIT, addWatched, plannedAlerts, pruneWatched, readWatched, saveWatched, syncWatched } from './watchedMatches'

const MIN = 60_000
const KICKOFF = '2026-12-20T20:00:00Z'
const at = (minutesBefore) => Date.parse(KICKOFF) - minutesBefore * MIN
const match = (id, extra = {}) => ({
    id,
    status: 'scheduled',
    utc_date: KICKOFF,
    competition: { name: 'Primera Division' },
    home_team: { id: 81, name: 'FC Barcelona', short_name: 'Barça' },
    away_team: { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid' },
    ...extra,
})
const memory = () => {
    const data = {}
    return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)) }
}

beforeEach(() => Object.defineProperty(window, 'localStorage', { value: memory(), configurable: true }))

describe('watched matches', () => {
    it('keeps a list per user id', () => {
        saveWatched('u1', addWatched([], match(1)).list)
        expect(readWatched('u1')).toEqual([{ id: 1, kickoff: KICKOFF, home: 'Barça', away: 'Real Madrid', competition: 'Primera Division' }])
        expect(readWatched('u2')).toEqual([])
    })

    it(`takes at most ${WATCH_LIMIT} matches and drops none to make room`, () => {
        let list = []
        for (let id = 1; id <= WATCH_LIMIT; id += 1) list = addWatched(list, match(id)).list
        const r = addWatched(list, match(99))
        expect(r).toMatchObject({ added: false, full: true })
        expect(r.list).toHaveLength(WATCH_LIMIT)
        expect(r.list.some((e) => e.id === 99)).toBe(false)
    })

    it('drops a match after full time, or 7 days after kick-off', () => {
        const list = addWatched(addWatched([], match(1)).list, match(2)).list
        expect(syncWatched(list, match(1, { status: 'finished' })).map((e) => e.id)).toEqual([2])
        expect(pruneWatched(list, Date.parse(KICKOFF) + 6 * 24 * 60 * MIN)).toHaveLength(2)
        expect(pruneWatched(list, Date.parse(KICKOFF) + 7 * 24 * 60 * MIN)).toEqual([])
    })
})

describe('plannedAlerts', () => {
    const list = addWatched([], match(1)).list

    it('plans 1 hour and 15 minutes before kick-off, with the texts', () => {
        const alerts = plannedAlerts(list, at(120))
        expect(alerts.map((a) => [a.key, a.at, a.title])).toEqual([
            ['soon60:1', at(60), '1 hour to kick-off: Barça vs Real Madrid'],
            ['soon15:1', at(15), '15 minutes to kick-off: Barça vs Real Madrid'],
        ])
        expect(alerts[0].link).toBe('/results/1')
        expect(alerts[0].message).toMatch(/^Primera Division · kick-off /)
    })

    it('skips alerts whose time has passed, never sending them late', () => {
        expect(plannedAlerts(list, at(40)).map((a) => a.key)).toEqual(['soon15:1'])
        expect(plannedAlerts(list, at(15))).toEqual([]) // exactly at the moment: already passed
        expect(plannedAlerts(list, at(5))).toEqual([])
    })

    it('moves the alerts when the kick-off time changes', () => {
        const moved = syncWatched(list, match(1, { utc_date: '2026-12-21T18:30:00Z' }))
        expect(moved[0].kickoff).toBe('2026-12-21T18:30:00Z')
        expect(plannedAlerts(moved, at(120)).map((a) => a.at)).toEqual([
            Date.parse('2026-12-21T17:30:00Z'),
            Date.parse('2026-12-21T18:15:00Z'),
        ])
        expect(syncWatched(moved, match(1, { utc_date: '2026-12-21T18:30:00Z' }))).toBe(moved) // unchanged: same list
    })
})
