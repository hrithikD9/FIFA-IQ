import { describe, expect, it } from 'vitest'
import { diffLive, followedTeams, fullTimeToast, kickOffToast } from './liveToasts'

const LIGA = { name: 'Primera Division' }
const BARCA = { id: 81, name: 'FC Barcelona', short_name: 'Barça' }
const MADRID = { id: 86, name: 'Real Madrid CF', short_name: 'Real Madrid' }
const SPAIN = { id: 760, name: 'Spain', short_name: 'Spain' }
const FRANCE = { id: 773, name: 'France', short_name: 'France' }

const match = (id, home, away, extra = {}) => ({
    id,
    status: 'live',
    is_international: false,
    competition: LIGA,
    home_team: home,
    away_team: away,
    score: { home: 0, away: 0 },
    ...extra,
})
const score = (m, home, away) => ({ ...m, score: { home, away } })

const teams = followedTeams([{ entity_type: 'club', entity_id: 81 }])
const clasico = match(1, BARCA, MADRID)
const keys = (r) => r.toasts.map((t) => t.key)

describe('followedTeams', () => {
    it('watches followed clubs and national teams, and the club of a followed player', () => {
        const t = followedTeams([
            { entity_type: 'club', entity_id: '81' },
            { entity_type: 'national_team', entity_id: 760 },
            { entity_type: 'player', entity_id: 7, meta: { team_id: 57 } },
            { entity_type: 'player', entity_id: 8, meta: {} }, // club unknown: nothing to watch
        ])
        expect([...t.clubs]).toEqual([81, 57])
        expect([...t.nations]).toEqual([760])
    })
})

describe('diffLive', () => {
    it('only records a baseline on the first poll: no toasts for matches already on', () => {
        const r = diffLive(null, [score(clasico, 2, 1)], teams)
        expect(r.toasts).toEqual([])
        expect(r.gone).toEqual([])
        expect(r.baseline.get(1).score).toEqual({ home: 2, away: 1 })
    })

    it('announces the kick-off of a followed match', () => {
        const { baseline } = diffLive(null, [], teams)
        const r = diffLive(baseline, [clasico, match(2, { id: 57, name: 'Arsenal' }, { id: 64, name: 'Liverpool' })], teams)
        expect(keys(r)).toEqual(['live:1']) // not the match nobody followed
        expect(r.toasts[0]).toMatchObject({
            kind: 'match_reminder',
            title: 'Kick-off: Barça vs Real Madrid',
            message: 'Primera Division · live now (scores are delayed on the free data tier)',
            link: '/results/1',
        })
    })

    it('adds a followed match that appears with goals already in it silently (no "kick-off")', () => {
        const { baseline } = diffLive(null, [], teams)
        expect(diffLive(baseline, [score(clasico, 1, 0)], teams).toasts).toEqual([])
    })

    it('leaves goals to the server, however the score changes', () => {
        const a = diffLive(null, [clasico], teams)
        const b = diffLive(a.baseline, [score(clasico, 1, 0)], teams)
        const c = diffLive(b.baseline, [score(clasico, 0, 0)], teams) // taken back
        expect([...b.toasts, ...c.toasts, ...diffLive(c.baseline, [score(clasico, 1, 0)], teams).toasts]).toEqual([])
        expect(b.baseline.get(1).score).toEqual({ home: 1, away: 0 })
    })

    it('lists followed matches that left the feed, without calling them finished', () => {
        const a = diffLive(null, [score(clasico, 2, 1), match(2, { id: 57 }, { id: 64 })], teams)
        const r = diffLive(a.baseline, [], teams)
        expect(r.toasts).toEqual([])
        expect(r.gone.map((m) => m.id)).toEqual([1])
        expect(r.baseline.size).toBe(0)
    })

    it('tells club and national-team ids apart, and shows a followed player as their club', () => {
        const nations = followedTeams([{ entity_type: 'national_team', entity_id: 760 }])
        const intl = match(3, SPAIN, FRANCE, { is_international: true, competition: { name: 'Friendlies' } })
        const clubWith760 = match(4, { id: 760, name: 'Some club' }, MADRID)
        const r = diffLive(new Map(), [intl, clubWith760], nations)
        expect(keys(r)).toEqual(['live:3'])

        const viaPlayer = followedTeams([{ entity_type: 'player', entity_id: 7, meta: { team_id: 81 } }])
        expect(diffLive(new Map(), [clasico], viaPlayer).toasts[0].title).toBe('Kick-off: Barça vs Real Madrid')
    })
})

describe('fullTimeToast', () => {
    it('matches the notifier: score, winner, draw or penalties', () => {
        expect(fullTimeToast({ ...clasico, status: 'finished', score: { home: 2, away: 1, winner: 'home' } })).toEqual({
            key: 'result:1',
            matchId: 1,
            kind: 'result',
            title: 'FT: Barça 2–1 Real Madrid',
            message: 'Primera Division · Barça win',
            link: '/results/1',
        })
        expect(fullTimeToast({ ...clasico, score: { home: 1, away: 1, winner: 'draw' } }).message).toBe('Primera Division · Draw')
        const pens = fullTimeToast({ ...clasico, score: { home: 1, away: 1, winner: 'draw', penalties: { home: 4, away: 3 }, advanced: 'home' } })
        expect(pens.title).toBe('FT: Barça 1–1 Real Madrid (4–3 pens)')
        expect(pens.message).toBe('Primera Division · Barça win on penalties')
    })

    it('never names a scorer', () => {
        const texts = [kickOffToast(clasico), fullTimeToast({ ...clasico, score: { home: 1, away: 0, winner: 'home' } })]
            .map((t) => `${t.title} ${t.message}`)
            .join(' ')
        expect(texts).not.toMatch(/scored|scorer|assist/i)
    })
})
