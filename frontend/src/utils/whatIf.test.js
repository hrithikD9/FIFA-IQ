import { describe, expect, it } from 'vitest'
import { buildOverrides, clampDate, initialScenario, scenarioPresets, yearBefore } from './whatIf'

const base = { homeTeam: 'Spain', awayTeam: 'Brazil', neutral: false, matchType: 'friendly', asOf: '2026-11-18' }

describe('what-if helpers', () => {
    it('sends nothing for the real inputs and only what changed otherwise', () => {
        expect(buildOverrides(initialScenario(base), base)).toEqual({})
        const s = { ...initialScenario(base), venue: 'away', form: 'home_year', eloAway: -25 }
        expect(buildOverrides(s, base)).toEqual({ venue: 'away', form_year_earlier: 'home', elo_shift_away: -25 })
        expect(buildOverrides({ ...initialScenario(base), form: 'date', formDate: '' }, base)).toEqual({})
        expect(buildOverrides({ ...initialScenario(base), form: 'date', formDate: '2010-06-01' }, base)).toEqual({ form_date: '2010-06-01' })
    })

    it('starts a neutral fixture at a neutral venue', () => {
        const neutralBase = { ...base, neutral: true }
        expect(initialScenario(neutralBase).venue).toBe('neutral')
        expect(buildOverrides({ ...initialScenario(neutralBase), venue: 'home' }, neutralBase)).toEqual({ venue: 'home' })
    })

    it('counts a year as 365 days and keeps dates in the dataset range', () => {
        expect(yearBefore('2026-11-18')).toBe('2025-11-18')
        expect(yearBefore('2024-03-01')).toBe('2023-03-02') // 2024 is a leap year
        expect(clampDate('2027-01-01', '1872-11-30', '2026-11-17')).toBe('2026-11-17')
        expect(clampDate('1800-01-01', '1872-11-30', '2026-11-17')).toBe('1872-11-30')
    })

    it('offers presets that fill the controls from the real inputs', () => {
        const [venue, type, form] = scenarioPresets(base, { dataFrom: '1872-11-30', dataUpTo: '2026-11-17' })
        expect(venue.label).toBe('Play at a neutral venue')
        expect(buildOverrides(venue.scenario, base)).toEqual({ venue: 'neutral' })
        expect(buildOverrides(type.scenario, base)).toEqual({ match_type: 'world_cup' })
        expect(buildOverrides(form.scenario, base)).toEqual({ form_date: '2025-11-18' })
        const flipped = scenarioPresets({ ...base, neutral: true, matchType: 'world_cup' })
        expect(flipped.map((p) => p.label)).toEqual(['Give Spain home advantage', 'Make it a friendly', "Last year's form"])
    })
})
