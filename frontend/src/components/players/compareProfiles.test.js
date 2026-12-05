import { describe, expect, it } from 'vitest'
import { compareProfile, leader, metrics } from './compareProfiles'

const LIGA = { code: 'PD', name: 'Primera Division' }
const labels = (p) => p.rows.map((r) => r.label)

describe('compareProfile', () => {
    it('picks the measures by position', () => {
        expect(compareProfile('ATT', 'ATT').id).toBe('ATT')
        expect(labels(compareProfile('ATT', 'ATT'))[0]).toBe('Goals')
        expect(labels(compareProfile('MID', 'MID'))[0]).toBe('Assists')
        expect(compareProfile('GK', 'GK').rows.every((r) => r.club)).toBe(true)
        expect(labels(compareProfile('DEF', 'DEF'))[0]).toBe('Clean sheets')
    })

    it('compares a forward and a midfielder on goal involvement, not goals alone', () => {
        const p = compareProfile('ATT', 'MID')
        expect(p).toEqual(compareProfile('MID', 'ATT'))
        expect(p.id).toBe('ATTACK')
        expect(labels(p)[0]).toBe('Goal involvements')
        expect(labels(p)).not.toContain('Goals per match')
        expect(labels(p)).not.toContain('Non-penalty goals')
    })

    it('handles mixed and unknown positions', () => {
        expect(compareProfile('DEF', 'GK').id).toBe('DEFENCE')
        expect(compareProfile('ATT', 'DEF').id).toBe('MIXED')
        expect(compareProfile(null, 'MID').id).toBe('ATTACK')
        expect(compareProfile(null, 'GK').id).toBe('MIXED')
    })
})

describe('metrics', () => {
    it('combines club competitions and adds the club context', () => {
        const m = metrics({
            season_stats: [
                { competition: LIGA, played: 10, goals: 6, assists: 2, penalties: 2 },
                { competition: { code: 'CL' }, played: 4, goals: 1, assists: 1, penalties: 0 },
            ],
            club_record: { competition: LIGA, played: 10, goals_for: 20, goals_against: 8, clean_sheets: 4 },
        })
        expect(m).toMatchObject({ goals: 7, assists: 3, involvements: 10, nonPenaltyGoals: 5, played: 14, cleanSheets: 4, conceded: 8 })
        expect(m.share).toBe(0.4) // (6 + 2) of the club's 20 league goals
        expect(m.cleanSheetRate).toBe(0.4)
        expect(m.concededPerMatch).toBe(0.8)
    })

    it('leaves unknown numbers empty instead of zero', () => {
        const m = metrics({ season_stats: [], club_record: null })
        expect(m.goals).toBeNull()
        expect(m.share).toBeNull()
        expect(m.cleanSheets).toBeNull()
    })
})

describe('leader', () => {
    it('knows when lower is better', () => {
        expect(leader({}, 3, 1)).toBe('a')
        expect(leader({ lower: true }, 3, 1)).toBe('b')
        expect(leader({}, 2, 2)).toBeNull()
        expect(leader({}, null, 2)).toBeNull()
        expect(leader({ neutral: true }, 10, 9)).toBeNull()
    })
})
