import { describe, expect, it } from 'vitest'
import {
    addDays,
    fromIsoDate,
    initials,
    ordinal,
    pct0,
    splitPercents,
    predictionState,
    prettyStage,
    resultFor,
    teamCode,
    timeAgo,
    toIsoDate,
} from './football'

const match = (status, winner, homeId = 81, awayId = 86) => ({
    status,
    home_team: { id: homeId },
    away_team: { id: awayId },
    score: { winner },
})

describe('resultFor', () => {
    it('returns W/D/L from the given team’s point of view', () => {
        expect(resultFor(match('finished', 'home'), 81)).toBe('W')
        expect(resultFor(match('finished', 'home'), 86)).toBe('L')
        expect(resultFor(match('finished', 'away'), 86)).toBe('W')
        expect(resultFor(match('finished', 'draw'), 81)).toBe('D')
    })

    it('ignores matches that are not finished', () => {
        // A live match can carry a provisional winner; it must not count as form.
        expect(resultFor(match('live', 'home'), 81)).toBeNull()
        expect(resultFor(match('scheduled', null), 81)).toBeNull()
    })
})

describe('teamCode', () => {
    it('prefers the official three-letter code', () => {
        expect(teamCode({ tla: 'FCB', name: 'FC Barcelona' })).toBe('FCB')
    })
    it('falls back to initials or the first letters of the name', () => {
        expect(teamCode({ name: 'Real Madrid CF' })).toBe('RMC')
        expect(teamCode({ name: 'Spain' })).toBe('SPA')
        expect(teamCode(null)).toBe('—')
    })
})

describe('formatting helpers', () => {
    it('ordinal', () => {
        expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual([
            '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st',
        ])
    })
    it('initials', () => {
        expect(initials('Erling Braut Haaland')).toBe('EB')
        expect(initials('')).toBe('?')
    })
    it('prettyStage', () => {
        expect(prettyStage('THIRD_PLACE')).toBe('Third Place')
        expect(prettyStage(null)).toBeNull()
    })
    it('pct0 rounds probabilities to whole percentages', () => {
        expect(pct0(0.3349)).toBe('33%')
        expect(pct0(undefined)).toBe('0%')
    })
})

describe('local dates', () => {
    it('round-trips YYYY-MM-DD in local time', () => {
        expect(toIsoDate(fromIsoDate('2026-11-28'))).toBe('2026-11-28')
    })
    it('adds days across month ends', () => {
        expect(toIsoDate(addDays(fromIsoDate('2026-11-30'), 1))).toBe('2026-12-01')
    })
})

describe('timeAgo', () => {
    const now = new Date('2026-11-28T12:00:00Z')
    it('describes recent times relatively', () => {
        expect(timeAgo('2026-11-28T11:59:40Z', now)).toBe('just now')
        expect(timeAgo('2026-11-28T11:30:00Z', now)).toBe('30 min ago')
        expect(timeAgo('2026-11-28T07:00:00Z', now)).toBe('5 h ago')
        expect(timeAgo('2026-11-27T12:00:00Z', now)).toBe('1 day ago')
    })
    it('handles missing values', () => {
        expect(timeAgo(null, now)).toBe('—')
    })
})

describe('predictionState', () => {
    it('carries the fixture link and treats internationals as neutral', () => {
        const m = {
            id: 537390,
            is_international: true,
            utc_date: '2026-07-19T19:00:00Z',
            competition: { name: 'FIFA World Cup' },
            home_team: { name: 'Spain' },
            away_team: { name: 'Argentina' },
        }
        expect(predictionState(m)).toEqual({
            home: 'Spain',
            away: 'Argentina',
            externalMatchId: 537390,
            neutral: true,
            competition: 'FIFA World Cup',
            utcDate: '2026-07-19T19:00:00Z',
            homeCrest: null,
            awayCrest: null,
            matchType: 'friendly',
        })
        expect(predictionState({ ...m, is_international: false }).neutral).toBe(false)
        expect(predictionState({ ...m, competition: { code: 'WC', name: 'FIFA World Cup' } }).matchType).toBe('world_cup')
    })

    it('gives a World Cup host home advantage, and keeps every other international neutral', () => {
        const wc = (home, away, utcDate = '2026-06-12T19:00:00Z') => ({
            id: 1,
            is_international: true,
            utc_date: utcDate,
            competition: { code: 'WC', name: 'FIFA World Cup' },
            home_team: home,
            away_team: away,
        })
        const usa = { name: 'United States', short_name: 'USA' }
        const mexico = { name: 'Mexico' }
        const canada = { name: 'Canada' }
        const paraguay = { name: 'Paraguay' }
        expect(predictionState(wc(usa, paraguay)).neutral).toBe(false)
        expect(predictionState(wc({ name: 'USA' }, paraguay)).neutral).toBe(false)
        expect(predictionState(wc(mexico, { name: 'South Africa' })).neutral).toBe(false)
        expect(predictionState(wc(canada, paraguay)).neutral).toBe(false)
        // Neither side hosts, both do, or only the listed away side does (the model can
        // only give the listed home side the advantage): neutral, which the user can change.
        expect(predictionState(wc({ name: 'Spain' }, paraguay)).neutral).toBe(true)
        expect(predictionState(wc(usa, mexico)).neutral).toBe(true)
        expect(predictionState(wc(paraguay, usa)).neutral).toBe(true)
        // Hosts only for their own tournament.
        expect(predictionState(wc(usa, paraguay, '2030-06-12T19:00:00Z')).neutral).toBe(true)
        expect(predictionState({ ...wc(usa, paraguay), competition: { code: 'EC', name: 'European Championship' } }).neutral).toBe(true)
    })
})

describe('splitPercents', () => {
    it('makes the three shown percentages add up to exactly 100', () => {
        // Rounded one by one these are 82 / 14 / 5 = 101.
        expect(splitPercents(0.8155, 0.1365, 0.048)).toEqual([81, 14, 5])
        // ... and these 33 / 33 / 33 = 99.
        expect(splitPercents(1 / 3, 1 / 3, 1 / 3)).toEqual([34, 33, 33])
        for (let i = 0; i < 500; i += 1) {
            const a = Math.random()
            const b = Math.random() * (1 - a)
            const parts = splitPercents(a, b, 1 - a - b)
            expect(parts.reduce((x, y) => x + y, 0)).toBe(100)
            parts.forEach((v, k) => expect(Math.abs(v - [a, b, 1 - a - b][k] * 100)).toBeLessThan(1))
        }
    })

    it('keeps exact values and handles missing ones', () => {
        expect(splitPercents(0.5, 0.25, 0.25)).toEqual([50, 25, 25])
        expect(splitPercents(undefined, undefined, undefined)).toEqual([0, 0, 0])
    })
})
