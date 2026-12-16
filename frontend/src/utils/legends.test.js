import { describe, expect, it } from 'vitest'
import { achievementIcon, careerClubs, careerSpan, formatDate, groupAwards, groupHonours, legendFlagUrl, listYears, yearsLabel } from './legends'

describe('legends helpers', () => {
    it('shows the senior career span, never a guess', () => {
        expect(careerSpan({ first: 1972, last: 1987, present: false })).toBe('1972–1987')
        expect(careerSpan({ first: 2004, last: null, present: true })).toBe('2004–present')
        expect(careerSpan({ first: 1950, last: 1950, present: false })).toBe('1950')
        expect(careerSpan({ first: null, last: null, present: false })).toBeNull()
        expect(careerSpan(undefined)).toBeNull()
    })

    it('labels spells', () => {
        expect(yearsLabel(2026, null, true)).toBe('2026–')
        expect(yearsLabel(2018, 2018)).toBe('2018')
        expect(yearsLabel(1996, 2004)).toBe('1996–2004')
        expect(yearsLabel(null, null)).toBeNull()
    })

    it('finds flags for historic teams by name and others by code', () => {
        expect(legendFlagUrl('Argentina', 'ar')).toBe('https://flagcdn.com/ar.svg')
        expect(legendFlagUrl('Soviet Union', null)).toMatch(/^https:\/\/upload\.wikimedia\.org\//)
        expect(legendFlagUrl('Nowhereland', 'xx')).toBe('https://flagcdn.com/xx.svg')
        expect(legendFlagUrl('Nowhereland', null)).toBeNull()
    })

    it('picks our own icon per achievement', () => {
        expect(achievementIcon("Ballon d'Or")).toBe('ball')
        expect(achievementIcon('European Golden Shoe')).toBe('boot')
        expect(achievementIcon("IFFHS World's Best Top Division Goal Scorer")).toBe('boot')
        expect(achievementIcon('La Liga Player of the Month')).toBe('medal') // an award, not a trophy
        expect(achievementIcon('Laureus World Sportsman of the Year')).toBe('medal')
        expect(achievementIcon('FIFA World Cup', { honour: true })).toBe('cup')
        expect(achievementIcon('Olympic Games', { honour: true })).toBe('medal')
    })

    it('groups honours: the national team first, then the most won', () => {
        const h = (team, competition, season) => ({ team, competition, season, source: `https://en.wikipedia.org/wiki/${season}`, curated: true })
        const groups = groupHonours(
            [h('Barcelona', 'La Liga', '2004–05'), h('Barcelona', 'La Liga', '2005–06'), h('Barcelona', 'Copa del Rey', '2008–09'), h('Argentina', 'FIFA World Cup', '2022')],
            'Argentina',
        )
        expect(groups.map((g) => [g.competition, g.count])).toEqual([['FIFA World Cup', 1], ['La Liga', 2], ['Copa del Rey', 1]])
        expect(groups[1].items.map((i) => i.source)).toEqual(['https://en.wikipedia.org/wiki/2004–05', 'https://en.wikipedia.org/wiki/2005–06'])
    })

    it('groups awards by name, the most won first, keeping missing years missing', () => {
        const a = (name, year) => ({ name, year, source: 'https://www.wikidata.org/wiki/Q615#P166' })
        const groups = groupAwards([a('Golden Boy', 2005), a("Ballon d'Or", 2009), a("Ballon d'Or", 2010), a('Pichichi', null)])
        expect(groups.map((g) => [g.name, g.count, g.years])).toEqual([["Ballon d'Or", 2, [2009, 2010]], ['Golden Boy', 1, [2005]], ['Pichichi', 1, []]])
        expect(listYears([])).toBeNull()
        expect(listYears([1, 2, 3, 4, 5], 3)).toBe('1, 2, 3 and 2 more')
    })

    it('lists first-team clubs once, in order', () => {
        const clubs = [
            { name: 'FC Barcelona C', first_team: false },
            { name: 'FC Barcelona', first_team: true },
            { name: 'Paris Saint-Germain FC', first_team: true },
            { name: 'FC Barcelona', first_team: true },
        ]
        expect(careerClubs(clubs).map((c) => c.name)).toEqual(['FC Barcelona', 'Paris Saint-Germain FC'])
    })

    it('formats dates, or the year alone', () => {
        expect(formatDate('1987-06-24', 1987)).toBe('24 June 1987')
        expect(formatDate(null, 1903)).toBe('1903')
        expect(formatDate(null, null)).toBeNull()
    })
})
